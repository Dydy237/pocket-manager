"""
Double authentification (TOTP, RFC 6238 : 6 chiffres, pas de 30 s, HMAC-SHA1), compatible avec
Google Authenticator, Microsoft Authenticator, Authy…

- Obligatoire pour l'équipe (is_staff) : sans elle, l'espace Admin est refusé (ADMIN_REQUIRE_MFA).
- Facultative pour les utilisateurs, dans Paramètres.
- Le secret est chiffré en base (même clé que les pièces KYC). Un code accepté ne peut pas resservir.
- 8 codes de secours à usage unique, montrés une seule fois, gardés seulement en empreinte.
- Connexion : après le mot de passe, le serveur renvoie « otp_required » et un ticket signé valable
  5 minutes ; le code est vérifié par POST /auth/login/otp/, qui ouvre alors la session.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from django.conf import settings
from django.contrib.auth import authenticate
from django.core import signing
from django.core.cache import cache
from django.db import transaction
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import kyc
from .models import SecurityEvent, User, UserMfa

STEP, DIGITS, WINDOW = 30, 6, 1
TICKET_SALT, TICKET_AGE = "pm-mfa-login", 300
MAX_FAILS = 8  # essais de code par compte et par quart d'heure


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def code_at(secret: str, step: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    o = digest[-1] & 0x0F
    return str((struct.unpack(">I", digest[o:o + 4])[0] & 0x7FFFFFFF) % 10**DIGITS).zfill(DIGITS)


def secret_of(m: UserMfa) -> str:
    return kyc.decrypt(m.secret).decode()


def _hash(code: str) -> str:
    return hashlib.sha256(code.replace("-", "").replace(" ", "").lower().encode()).hexdigest()


def enabled(user) -> bool:
    return UserMfa.objects.filter(user=user, confirmed=True).exists()


def check(m: UserMfa, code: str, *, allow_backup=True) -> bool:
    """Vérifie un code TOTP (fenêtre ±30 s, jamais deux fois le même) ou un code de secours."""
    code = (code or "").strip().replace(" ", "")
    if code.isdigit() and len(code) == DIGITS:
        now = int(time.time()) // STEP
        sec = secret_of(m)
        for step in range(now - WINDOW, now + WINDOW + 1):
            if step > m.last_step and hmac.compare_digest(code_at(sec, step), code):
                UserMfa.objects.filter(pk=m.pk).update(last_step=step)
                m.last_step = step
                return True
        return False
    if allow_backup and 8 <= len(code) <= 11:
        h = _hash(code)
        if h in m.backup_hashes:
            m.backup_hashes = [x for x in m.backup_hashes if x != h]
            m.save(update_fields=["backup_hashes"])
            return True
    return False


def _fails_key(user) -> str:
    return f"mfa-fails:{user.pk}"


def too_many_fails(user) -> bool:
    return (cache.get(_fails_key(user)) or 0) >= MAX_FAILS


def count_fail(user):
    k = _fails_key(user)
    cache.add(k, 0, 900)
    try:
        cache.incr(k)
    except ValueError:
        cache.set(k, 1, 900)


def issue_ticket(user) -> str:
    return signing.dumps({"u": str(user.pk), "v": user.session_version}, salt=TICKET_SALT)


def qr_svg_data_uri(uri: str) -> str:
    import io

    import segno

    buf = io.BytesIO()
    segno.make(uri, error="m").save(buf, kind="svg", scale=6, border=2, dark="#0c1c16", light="#ffffff", xmldecl=False)
    return "data:image/svg+xml;base64," + base64.b64encode(buf.getvalue()).decode()


# ---------------------------------------------------------------- Vues


def _record(kind, request, user, detail):
    from .views import record

    record(kind, request, user, detail)


class MfaStatus(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        m = UserMfa.objects.filter(user=request.user, confirmed=True).first()
        return Response({"enabled": bool(m), "required": request.user.is_staff, "backupLeft": len(m.backup_hashes) if m else 0})


class MfaSetup(APIView):
    """Prépare un nouveau secret (non actif tant qu'un code n'a pas été confirmé)."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_email"

    def post(self, request):
        if enabled(request.user):
            return Response({"detail": "La double authentification est déjà active.", "code": "mfa_enabled"}, status=status.HTTP_409_CONFLICT)
        sec = new_secret()
        UserMfa.objects.update_or_create(user=request.user, defaults={"secret": kyc.encrypt(sec.encode()), "confirmed": False, "last_step": 0, "backup_hashes": []})
        uri = f"otpauth://totp/{quote('PocketManager:' + request.user.email)}?secret={sec}&issuer=PocketManager&digits={DIGITS}&period={STEP}"
        return Response({"secret": " ".join(sec[i:i + 4] for i in range(0, len(sec), 4)), "qr": qr_svg_data_uri(uri)})


class MfaConfirm(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request):
        m = UserMfa.objects.filter(user=request.user, confirmed=False).first()
        if m is None:
            return Response({"detail": "Recommencez l’activation.", "code": "mfa_no_setup"}, status=status.HTTP_400_BAD_REQUEST)
        if not check(m, str(request.data.get("code", "")), allow_backup=False):
            return Response({"detail": "Code incorrect. Vérifiez l’heure du téléphone et tapez le code affiché maintenant.", "code": "mfa_bad_code"}, status=status.HTTP_400_BAD_REQUEST)
        codes = [f"{secrets.token_hex(2)}-{secrets.token_hex(2)}" for _ in range(8)]
        m.confirmed, m.backup_hashes = True, [_hash(c) for c in codes]
        m.save(update_fields=["confirmed", "backup_hashes"])
        _record(SecurityEvent.Kind.MFA, request, request.user, "double authentification activée")
        from . import emails

        emails.send_mfa_changed(request.user, True)
        return Response({"backupCodes": codes})


class MfaDisable(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request):
        m = UserMfa.objects.filter(user=request.user, confirmed=True).first()
        if m is None:
            return Response({"detail": "La double authentification n’est pas active.", "code": "mfa_disabled"}, status=status.HTTP_400_BAD_REQUEST)
        if not request.user.check_password(str(request.data.get("password", ""))) or not check(m, str(request.data.get("code", ""))):
            return Response({"detail": "Mot de passe ou code incorrect.", "code": "mfa_bad_code"}, status=status.HTTP_400_BAD_REQUEST)
        m.delete()
        _record(SecurityEvent.Kind.MFA, request, request.user, "double authentification désactivée")
        from . import emails

        emails.send_mfa_changed(request.user, False)
        return Response({"detail": "Double authentification désactivée."})


class LoginOtp(APIView):
    """Deuxième étape de la connexion : ticket signé (5 min) + code."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request):
        from .views import finish_login

        bad = Response({"detail": "Code incorrect ou expiré. Reconnectez-vous si besoin.", "code": "mfa_bad_code"}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            data = signing.loads(str(request.data.get("ticket", "")), salt=TICKET_SALT, max_age=TICKET_AGE)
            user = User.objects.get(pk=data["u"], is_active=True, is_email_verified=True)
        except (signing.BadSignature, User.DoesNotExist, KeyError, ValueError, TypeError):
            return bad
        if data.get("v") != user.session_version:
            return bad
        if too_many_fails(user):
            return Response({"detail": "Trop de codes incorrects. Patientez un quart d’heure.", "code": "throttled"}, status=status.HTTP_429_TOO_MANY_REQUESTS)
        with transaction.atomic():
            m = UserMfa.objects.select_for_update().filter(user=user, confirmed=True).first()
            ok = m is not None and check(m, str(request.data.get("otp", "")))
        if not ok:
            count_fail(user)
            _record(SecurityEvent.Kind.LOGIN_FAIL, request, user, "code de double authentification incorrect")
            return bad
        return finish_login(user, request)
