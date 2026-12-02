from django.conf import settings
from django.contrib import admin
from django.http import JsonResponse
from django.urls import include, path


def health(_request):
    return JsonResponse({"status": "ok"})


urlpatterns = [
    path("api/v1/auth/", include("accounts.urls")),
    path("api/v1/health/", health),
]

# L'administration Django n'est exposée qu'en développement, sous une adresse non devinable en production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
elif getattr(settings, "ADMIN_URL", ""):
    urlpatterns.append(path(settings.ADMIN_URL, admin.site.urls))
