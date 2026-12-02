"""
Jetons de session avec un numéro de version.

Chaque jeton porte la version de session du compte (« sv »). Changer de mot de passe,
le réinitialiser, se déconnecter de tous les appareils ou être suspendu augmente cette version :
tous les jetons émis avant, y compris les jetons d'accès de 10 minutes, cessent aussitôt de marcher.
"""

from django.db.models import F
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed
from rest_framework_simplejwt.tokens import RefreshToken


def issue(user) -> RefreshToken:
    refresh = RefreshToken.for_user(user)
    refresh["sv"] = user.session_version  # recopié dans le jeton d'accès
    return refresh


def end_all_sessions(user):
    """Rend tous les jetons existants du compte inutilisables, immédiatement."""
    from accounts.views import revoke_all

    type(user).objects.filter(pk=user.pk).update(session_version=F("session_version") + 1)
    user.refresh_from_db(fields=["session_version"])
    revoke_all(user)


def version_ok(user, token) -> bool:
    return int(token.get("sv", 0)) == user.session_version


class VersionedJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if not version_ok(user, validated_token):
            raise AuthenticationFailed("Session expirée. Reconnectez-vous.", code="session_revoked")
        return user
