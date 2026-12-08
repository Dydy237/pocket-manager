"""
Mode maintenance : réglé depuis l'espace Admin.

Pendant la maintenance, seuls les comptes de l'équipe (is_staff) utilisent l'application.
Les autres voient le message choisi par l'administrateur (par exemple « tout sera prêt d'ici 18 h ») :
- à l'ouverture de l'application et sur chaque opération (permission par défaut de l'API) ;
- à la connexion et à l'inscription (vérifié dans ces vues) ;
- sur les pages publiques, qui lisent GET /api/v1/status/.
Déconnexion, profil et appareils restent accessibles : ils déclarent leurs propres permissions.
"""

from rest_framework import status
from rest_framework.exceptions import APIException
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from .models import PlatformConfig

DEFAULT_MESSAGE = "PocketManager est en maintenance. Revenez dans quelques minutes."


def message(cfg: PlatformConfig) -> str:
    return (cfg.maintenance_message or "").strip() or DEFAULT_MESSAGE


class Maintenance(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_code = "maintenance"
    default_detail = DEFAULT_MESSAGE


def blocked(user) -> str | None:
    """Message de maintenance si cet utilisateur doit être bloqué, sinon None."""
    if user is not None and getattr(user, "is_staff", False):
        return None
    cfg = PlatformConfig.get()
    return message(cfg) if cfg.maintenance else None


def blocked_response(msg: str) -> Response:
    return Response({"detail": msg, "code": "maintenance"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class NotInMaintenance(BasePermission):
    def has_permission(self, request, view):
        msg = blocked(request.user)
        if msg:
            raise Maintenance(msg)
        return True

