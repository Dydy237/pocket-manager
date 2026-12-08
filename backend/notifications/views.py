"""Abonnement aux notifications push, envoi de test, et tâche planifiée des relances."""

import hmac

from django.db import transaction
from django.utils.decorators import method_decorator

from django.conf import settings
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.devices import label as device_label

from . import reminders, webpush
from .models import PushSubscription


def _clean_key(v, max_len):
    v = str(v or "").strip()
    if not v or len(v) > max_len or not all(c.isalnum() or c in "-_=" for c in v):
        raise ValueError
    return v


class Push(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "push"

    def get(self, request):
        return Response({"enabled": webpush.enabled(), "publicKey": settings.VAPID_PUBLIC_KEY or None,
                         "devices": PushSubscription.objects.filter(user=request.user).count()})

    def post(self, request):
        if not webpush.enabled():
            return Response({"detail": "Les notifications ne sont pas encore activées sur le serveur.", "code": "push_disabled"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        d = request.data
        endpoint = str(d.get("endpoint") or "")
        keys = d.get("keys") if isinstance(d.get("keys"), dict) else {}
        try:
            if len(endpoint) > 1000 or not webpush.endpoint_allowed(endpoint):
                raise ValueError
            p256dh, auth = _clean_key(keys.get("p256dh"), 200), _clean_key(keys.get("auth"), 100)
        except ValueError:
            return Response({"detail": "Abonnement invalide.", "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
        # Un appareil partagé change de compte : l'abonnement suit la personne connectée.
        PushSubscription.objects.update_or_create(
            endpoint=endpoint, defaults={"user": request.user, "p256dh": p256dh, "auth": auth, "label": device_label(request.headers.get("User-Agent", "")), "failures": 0}
        )
        return Response({"ok": True}, status=status.HTTP_201_CREATED)

    def delete(self, request):
        endpoint = str(request.data.get("endpoint") or "")
        qs = PushSubscription.objects.filter(user=request.user)
        (qs.filter(endpoint=endpoint) if endpoint else qs).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class PushTest(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "push"

    def post(self, request):
        u = request.user
        n = webpush.notify(u, webpush.say(u, "Les notifications fonctionnent", "Notifications work"),
                           webpush.say(u, "Vous recevrez ici vos rappels et alertes PocketManager.", "You will receive your PocketManager reminders and alerts here."), "/app.html#/notifications", "test")
        if not n:
            return Response({"detail": "Aucun appareil n’a reçu la notification. Réactivez-les sur ce téléphone.", "code": "push_none"}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"detail": f"Notification envoyée sur {n} appareil{'s' if n > 1 else ''}."})


@method_decorator(transaction.non_atomic_requests, name="dispatch")
class CronReminders(APIView):
    """Hors transaction unique : chaque relance et chaque échéance est enregistrée au fil de l'eau,
    et un incident en cours de route n'efface pas ce qui a déjà été envoyé.
    Appelé une fois par jour par Vercel Cron (GET) ou par n8n (GET ou POST), avec « Authorization: Bearer CRON_SECRET ».
    ?dry=1 : calcule sans rien envoyer."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = []

    def _authorized(self, request) -> bool:
        secret = settings.CRON_SECRET
        given = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        return bool(secret) and hmac.compare_digest(given.encode(), secret.encode())

    def get(self, request):
        if not self._authorized(request):
            return Response({"detail": "Introuvable.", "code": "not_found"}, status=status.HTTP_404_NOT_FOUND)
        dry = request.query_params.get("dry") == "1"
        from finance import recurring

        out = reminders.run(dry=dry)
        out["recurring"] = {"skipped": "dry"} if dry else recurring.run_due()  # opérations automatiques de tous les comptes
        if not dry:
            from accounts.management.commands.purger_donnees import purge

            out["purge"] = sum(purge().values())  # durées de conservation de la page Confidentialité
        return Response(out)

    post = get
