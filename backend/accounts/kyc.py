"""
Vérification d'identité (KYC), exigée pour accéder à la tontine.

L'utilisateur envoie, en une fois : CNI recto, CNI verso, une photo de lui, sa ville et ses numéros.
Chaque photo est :
- ouverte et vérifiée par Pillow (JPEG, PNG ou WebP seulement), redimensionnée (1600 px au plus),
  ré-encodée en JPEG : les métadonnées (position GPS…) disparaissent, les fichiers piégés aussi ;
- chiffrée en AES-256-GCM avant d'entrer en base. Une fuite de la base ne livre aucune pièce d'identité.
Seul un administrateur peut afficher une pièce, et chaque consultation est inscrite au journal d'audit.
"""

import base64
import io
import os
import re

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework import status
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .models import Kyc, KycDocument, SecurityEvent

MAX_BYTES = 4 * 1024 * 1024
ALLOWED = {"JPEG", "PNG", "WEBP"}
MAX_SIDE = 1600
FIELDS = {KycDocument.Kind.ID_FRONT: "CNI recto", KycDocument.Kind.ID_BACK: "CNI verso", KycDocument.Kind.SELFIE: "photo de vous"}
PHONE = re.compile(r"^\+?\d{8,15}$")

# ------------------------------------------------------------------ chiffrement

_V_ENV, _V_DERIVED = b"\x01", b"\x02"  # premier octet : quelle clé a chiffré le document


def _key(version: bytes) -> bytes:
    if version == _V_ENV:
        raw = settings.KYC_ENCRYPTION_KEY
        if not raw:
            raise RuntimeError("KYC_ENCRYPTION_KEY absente : document illisible.")
        key = base64.b64decode(raw)
        if len(key) != 32:
            raise RuntimeError("KYC_ENCRYPTION_KEY doit faire 32 octets (base64).")
        return key
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"pocketmanager-kyc", info=b"kyc-documents-v1").derive(settings.SECRET_KEY.encode())


def encrypt(plain: bytes) -> bytes:
    version = _V_ENV if settings.KYC_ENCRYPTION_KEY else _V_DERIVED
    nonce = os.urandom(12)
    return version + nonce + AESGCM(_key(version)).encrypt(nonce, plain, b"kyc")


def decrypt(blob: bytes) -> bytes:
    blob = bytes(blob)
    version, nonce, body = blob[:1], blob[1:13], blob[13:]
    return AESGCM(_key(version)).decrypt(nonce, body, b"kyc")


# ------------------------------------------------------------------ images


def process(raw: bytes) -> bytes:
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            fmt = probe.format
            probe.verify()
        if fmt not in ALLOWED:
            raise ValueError
        img = Image.open(io.BytesIO(raw))
        img = ImageOps.exif_transpose(img).convert("RGB")
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        img.save(out, "JPEG", quality=85, optimize=True)
        return out.getvalue()
    except (UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning, ValueError, OSError, SyntaxError):
        raise ValueError


def clean_text(value, label: str, max_len: int, required=True) -> str:
    v = str(value or "").strip()
    if not v:
        if required:
            raise ValueError(f"Indiquez {label}.")
        return ""
    if len(v) > max_len or any(ch in v for ch in "<>\x00"):
        raise ValueError(f"{label[0].upper()}{label[1:]} : valeur invalide.")
    return v


def clean_phone(value, label: str, required=True) -> str:
    v = re.sub(r"[\s.\-()]", "", str(value or ""))
    if not v and not required:
        return ""
    if not PHONE.match(v):
        raise ValueError(f"{label[0].upper()}{label[1:]} : 8 à 15 chiffres, avec l’indicatif si besoin (ex. +237 6 90 00 00 00).")
    return v


def summary(user) -> dict:
    k = Kyc.objects.filter(user=user).first()
    if k is None:
        return {"status": "none"}
    return {
        "status": k.status, "city": k.city, "phone": k.phone, "phone2": k.phone_2,
        "reason": k.rejection_reason if k.status == Kyc.Status.REJECTED else "",
        "submittedAt": k.submitted_at.isoformat(), "reviewedAt": k.reviewed_at.isoformat() if k.reviewed_at else None,
    }


def is_verified(user) -> bool:
    return Kyc.objects.filter(user=user, status=Kyc.Status.APPROVED).exists()


class KycView(APIView):
    parser_classes = [MultiPartParser]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "kyc"

    def get(self, request):
        return Response(summary(request.user))

    def post(self, request):
        from .views import record

        def bad(msg, code="invalid", st=status.HTTP_400_BAD_REQUEST):
            return Response({"detail": msg, "code": code}, status=st)

        current = Kyc.objects.filter(user=request.user).first()
        if current and current.status == Kyc.Status.PENDING:
            return bad("Votre dossier est déjà en cours d’examen.", "kyc_pending", status.HTTP_409_CONFLICT)
        if current and current.status == Kyc.Status.APPROVED:
            return bad("Votre identité est déjà vérifiée.", "kyc_approved", status.HTTP_409_CONFLICT)
        try:
            city = clean_text(request.data.get("city"), "votre ville", 80)
            phone = clean_phone(request.data.get("phone"), "le numéro de téléphone")
            phone_2 = clean_phone(request.data.get("phone_2"), "le second numéro", required=False)
        except ValueError as e:
            return bad(str(e))
        images = {}
        for kind, label in FIELDS.items():
            f = request.FILES.get(kind)
            if f is None:
                return bad(f"Ajoutez la photo : {label}.")
            if f.size > MAX_BYTES:
                return bad(f"Photo trop lourde ({label}) : 4 Mo au maximum.", "too_large", status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
            try:
                images[kind] = encrypt(process(f.read(MAX_BYTES + 1)))
            except ValueError:
                return bad(f"Photo illisible ({label}). Utilisez une image JPEG, PNG ou WebP.", "invalid_image")
        with transaction.atomic():
            k, _ = Kyc.objects.select_for_update().get_or_create(user=request.user, defaults={"city": city, "phone": phone})
            k.city, k.phone, k.phone_2 = city, phone, phone_2
            k.status, k.rejection_reason, k.submitted_at, k.reviewed_at, k.reviewed_by = Kyc.Status.PENDING, "", timezone.now(), None, None
            k.save()
            k.documents.all().delete()
            KycDocument.objects.bulk_create([KycDocument(kyc=k, kind=kind, data=blob) for kind, blob in images.items()])
        record(SecurityEvent.Kind.KYC, request, request.user, "dossier KYC envoyé")
        return Response(summary(request.user), status=status.HTTP_201_CREATED)
