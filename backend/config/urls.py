from django.conf import settings
from django.contrib import admin
from django.http import JsonResponse
from django.urls import include, path, re_path
from django.views.decorators.csrf import csrf_exempt

from accounts.avatar import AvatarImage
from accounts.views import PlatformStatus
from assistant.public import PublicChatView
from assistant.views import ChatView
from accounts.urls import admin_urlpatterns


@csrf_exempt  # ne fait rien : refuser en JSON, pas avec la page HTML de Django
def api_not_found(_request, *_args, **_kwargs):
    """Route d'API inconnue : réponse JSON courte, jamais la liste des routes."""
    return JsonResponse({"detail": "Introuvable.", "code": "not_found"}, status=404)


def health(_request):
    return JsonResponse({"status": "ok"})


urlpatterns = [
    path("api/v1/auth/", include("accounts.urls")),
    path("api/v1/health/", health),
    path("api/v1/status/", PlatformStatus.as_view()),
    path("api/v1/avatars/<str:pk>/", AvatarImage.as_view()),
    path("api/v1/ai/chat/", ChatView.as_view()),
    path("api/v1/ai/public-chat/", PublicChatView.as_view()),
    path("api/v1/admin/", include(admin_urlpatterns)),
    path("api/v1/", include("notifications.urls")),
    path("api/v1/", include("support.urls")),
    path("api/v1/", include("growth.urls")),
    path("api/v1/", include("finance.urls")),
    re_path(r"^api/", api_not_found),
]

# L'administration Django n'est exposée qu'en développement, sous une adresse non devinable en production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
elif getattr(settings, "ADMIN_URL", ""):
    urlpatterns.append(path(settings.ADMIN_URL, admin.site.urls))
