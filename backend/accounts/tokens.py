"""
Jetons de session avec un numéro de version.

Chaque jeton porte la version de session du compte (« sv »). Changer de mot de passe,
le réinitialiser, se déconnecter de tous les appareils ou être suspendu augmente cette version :
tous les jetons émis avant, y compris les jetons d'accès de 10 minutes, cessent aussitôt de marcher.
"""

from django.db.models import F
from django.utils import timezone
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed
from rest_framework_simplejwt.tokens import RefreshToken


def issue(user, device=None) -> RefreshToken:
    refresh = RefreshToken.for_user(user)
    refresh["sv"] = user.session_version  # recopié dans le jeton d'accès
    if device is not None:
        refresh["dev"] = str(device.pk)  # l'appareil : le déconnecter coupe aussi ses jetons d'accès
    return refresh


def end_all_sessions(user):
    """Rend tous les jetons existants du compte inutilisables, immédiatement."""
    from accounts.views import revoke_all

    from accounts.models import DeviceSession

    type(user).objects.filter(pk=user.pk).update(session_version=F("session_version") + 1)
    user.refresh_from_db(fields=["session_version"])
    revoke_all(user)
    DeviceSession.objects.filter(user=user, revoked_at__isnull=True).update(revoked_at=timezone.now())


def version_ok(user, token) -> bool:
    return int(token.get("sv", 0)) == user.session_version


def device_ok(token) -> bool:
    """Jeton rattaché à un appareil : refusé dès que cet appareil a été déconnecté."""
    from accounts.models import DeviceSession

    dev = token.get("dev")
    return dev is None or DeviceSession.objects.filter(pk=dev, revoked_at__isnull=True).exists()


class VersionedJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if not version_ok(user, validated_token) or not device_ok(validated_token):
            raise AuthenticationFailed("Session expirée. Reconnectez-vous.", code="session_revoked")
        return user
