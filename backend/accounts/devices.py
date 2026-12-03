"""
Appareils connectés : liste, déconnexion d'un appareil précis, alerte e-mail de nouvelle connexion.

Le nom affiché (« Chrome sur Android ») est déduit de l'en-tête User-Agent ; l'en-tête brut n'est jamais gardé.
"""

import re

from django.core.cache import cache
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from . import emails
from .models import DeviceSession, SecurityEvent

BROWSERS = [("Edge", r"Edg(e|A|iOS)?/"), ("Opera", r"OPR/|Opera"), ("Samsung Internet", r"SamsungBrowser"), ("Firefox", r"Firefox|FxiOS"),
            ("Chrome", r"Chrome|CriOS"), ("Safari", r"Safari")]
SYSTEMS = [("Android", r"Android"), ("iPhone", r"iPhone"), ("iPad", r"iPad"), ("Windows", r"Windows"), ("Mac", r"Mac OS X|Macintosh"),
           ("Linux", r"Linux")]
FAIL_ALERT_AT = 5  # échecs de connexion en une heure avant d'avertir le titulaire


def label(user_agent: str) -> str:
    ua = (user_agent or "")[:512]
    browser = next((n for n, rx in BROWSERS if re.search(rx, ua)), "Navigateur inconnu")
    system = next((n for n, rx in SYSTEMS if re.search(rx, ua)), "appareil inconnu")
    return f"{browser} sur {system}"


def open_device(user, request, alert=True) -> DeviceSession:
    """Nouvel appareil à la connexion. Premier passage d'un navigateur jamais vu : e-mail d'alerte au titulaire."""
    from .views import client_ip

    name = label(request.META.get("HTTP_USER_AGENT", ""))
    known = DeviceSession.objects.filter(user=user)
    first_ever = not known.exists()
    seen_before = known.filter(label=name).exists()
    device = DeviceSession.objects.create(user=user, label=name, ip=client_ip(request))
    if alert and not first_ever and not seen_before:
        emails.send_new_login(user, name, timezone.localtime(device.created_at))
    return device


def touch(device: DeviceSession) -> None:
    now = timezone.now()
    if (now - device.last_seen).total_seconds() > 900:
        DeviceSession.objects.filter(pk=device.pk).update(last_seen=now)


def count_failure(user) -> None:
    """Plusieurs échecs sur un compte en une heure : on prévient son titulaire (une seule fois par heure)."""
    key = f"pm:fails:{user.pk}"
    cache.add(key, 0, 3600)
    try:
        n = cache.incr(key)
    except ValueError:
        return
    if n == FAIL_ALERT_AT:
        emails.send_failed_logins(user, n)


def revoke(device: DeviceSession) -> None:
    DeviceSession.objects.filter(pk=device.pk, revoked_at__isnull=True).update(revoked_at=timezone.now())


class DeviceList(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        current = request.auth.get("dev") if request.auth else None
        rows = DeviceSession.objects.filter(user=request.user, revoked_at__isnull=True)
        return Response([
            {"id": str(d.id), "label": d.label, "createdAt": d.created_at, "lastSeen": d.last_seen, "current": str(d.id) == current}
            for d in rows
        ])


class DeviceDetail(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        from .views import record

        try:
            device = DeviceSession.objects.get(pk=pk, user=request.user, revoked_at__isnull=True)
        except DeviceSession.DoesNotExist:
            return Response({"detail": "Appareil introuvable.", "code": "not_found"}, status=status.HTTP_404_NOT_FOUND)
        revoke(device)
        record(SecurityEvent.Kind.LOGOUT, request, request.user, f"appareil déconnecté : {device.label}")
        return Response(status=status.HTTP_204_NO_CONTENT)
