"""Réponses d'erreur uniformes, en français, sans détail technique exploitable."""

import logging

from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_handler

log = logging.getLogger("pocketmanager.security")


def exception_handler(exc, context):
    from django.core.exceptions import RequestDataTooBig

    if isinstance(exc, RecursionError):  # JSON imbriqué à l'extrême : refusé proprement, sans planter
        return Response({"detail": "Requête mal formée.", "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
    if isinstance(exc, RequestDataTooBig):
        return Response({"detail": "Requête trop volumineuse.", "code": "too_large"}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
    response = drf_handler(exc, context)
    if response is None:
        # Erreur inattendue : rien de la pile d'appel ne part au client.
        log.exception("Erreur non gérée sur %s", context.get("view").__class__.__name__ if context.get("view") else "?")
        return Response({"detail": "Une erreur est survenue. Réessayez dans un instant.", "code": "server_error"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    data = response.data
    if response.status_code == 429:
        wait = getattr(exc, "wait", None)
        response.data = {"detail": "Trop de tentatives. Patientez avant de réessayer.", "code": "throttled", "retry_after": int(wait) if wait else None}
    elif isinstance(data, dict) and "detail" not in data:
        response.data = {"detail": "Certains champs sont invalides.", "code": "invalid", "fields": data}
    elif isinstance(data, list):
        response.data = {"detail": " ".join(str(x) for x in data), "code": "invalid"}
    elif isinstance(data, dict) and "code" not in data:
        code = getattr(getattr(exc, "detail", None), "code", None) or getattr(exc, "default_code", "error")
        response.data = {"detail": str(data["detail"]), "code": str(code)}
    return response
