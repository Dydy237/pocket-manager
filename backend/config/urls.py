from django.conf import settings
from django.contrib import admin
from django.http import JsonResponse
from django.urls import include, path

from accounts.avatar import AvatarImage
from assistant.public import PublicChatView
from assistant.views import ChatView
from accounts.urls import admin_urlpatterns


def health(_request):
    return JsonResponse({"status": "ok"})


urlpatterns = [
    path("api/v1/auth/", include("accounts.urls")),
    path("api/v1/health/", health),
    path("api/v1/avatars/<str:pk>/", AvatarImage.as_view()),
    path("api/v1/ai/chat/", ChatView.as_view()),
    path("api/v1/ai/public-chat/", PublicChatView.as_view()),
    path("api/v1/admin/", include(admin_urlpatterns)),
    path("api/v1/", include("finance.urls")),
]

# L'administration Django n'est exposée qu'en développement, sous une adresse non devinable en production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
elif getattr(settings, "ADMIN_URL", ""):
    urlpatterns.append(path(settings.ADMIN_URL, admin.site.urls))
