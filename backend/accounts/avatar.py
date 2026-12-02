"""
Photo de profil.

Une image envoyée par un utilisateur n'est jamais stockée ni renvoyée telle quelle :
elle est ouverte par Pillow, vérifiée, recadrée en carré de 256 px et ré-encodée en WebP.
Cela retire les métadonnées (position GPS de l'appareil photo…), et neutralise les fichiers
piégés (« polyglottes » HTML/SVG, images bombes). SVG et GIF sont refusés.
"""

import io

from django.http import HttpResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework import status
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .models import Avatar, SecurityEvent
from .views import record

MAX_BYTES = 3 * 1024 * 1024
ALLOWED = {"JPEG", "PNG", "WEBP"}
Image.MAX_IMAGE_PIXELS = 40_000_000  # au-delà : refus (protection contre les images bombes)


def process(raw: bytes) -> bytes:
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            fmt = probe.format
            probe.verify()
        if fmt not in ALLOWED:
            raise ValueError
        img = Image.open(io.BytesIO(raw))
        img = ImageOps.exif_transpose(img).convert("RGB")
        img = ImageOps.fit(img, (256, 256), method=Image.Resampling.LANCZOS)
        out = io.BytesIO()
        img.save(out, "WEBP", quality=85, method=4)
        return out.getvalue()
    except (UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning, ValueError, OSError, SyntaxError):
        raise ValueError("Ce fichier n’est pas une photo valide. Utilisez une image JPEG, PNG ou WebP.")


class AvatarUpload(APIView):
    parser_classes = [MultiPartParser]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "avatar"

    def post(self, request):
        f = request.FILES.get("photo")
        if f is None:
            return Response({"detail": "Choisissez une photo.", "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
        if f.size > MAX_BYTES:
            return Response({"detail": "Photo trop lourde : 3 Mo au maximum.", "code": "too_large"}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
        try:
            data = process(f.read(MAX_BYTES + 1))
        except ValueError as e:
            return Response({"detail": str(e), "code": "invalid_image"}, status=status.HTTP_400_BAD_REQUEST)
        # Nouvel identifiant à chaque photo : l'ancienne adresse cesse de fonctionner.
        Avatar.objects.filter(user=request.user).delete()
        a = Avatar.objects.create(user=request.user, data=data)
        record(SecurityEvent.Kind.AVATAR, request, request.user, "photo de profil changée")
        return Response({"avatar": f"/api/v1/avatars/{a.id}/"}, status=status.HTTP_201_CREATED)

    def delete(self, request):
        Avatar.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class AvatarImage(APIView):
    """Image publique mais à adresse non devinable (UUID aléatoire), servie avec des en-têtes stricts."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request, pk):
        try:
            a = Avatar.objects.only("data").get(pk=pk)
        except (Avatar.DoesNotExist, ValueError, Exception):
            return HttpResponse(status=404)
        r = HttpResponse(bytes(a.data), content_type="image/webp")
        r["Cache-Control"] = "private, max-age=86400"
        r["Content-Security-Policy"] = "default-src 'none'; sandbox"
        r["Cross-Origin-Resource-Policy"] = "same-site"
        return r
