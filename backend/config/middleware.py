"""
Compression des réponses de l'API (gzip).

/state/ renvoie tout le compte : environ 500 Ko pour un an d'opérations, 60 Ko une fois compressé.
Sur un réseau mobile, c'est la différence entre une seconde et plusieurs.

Les routes /auth/ ne sont jamais compressées : elles renvoient des jetons, et la compression d'une
réponse qui mêle un secret et un texte choisi par l'attaquant ouvre la porte à l'attaque BREACH.
Django ajoute en plus sa propre parade (octets aléatoires dans l'en-tête gzip).
"""

from django.middleware.gzip import GZipMiddleware

NEVER = ("/api/v1/auth/", "/api/v1/admin/kyc/")  # jetons ; pièces d'identité déjà compressées (JPEG)


class ApiGZipMiddleware(GZipMiddleware):
    def process_response(self, request, response):
        if request.path.startswith(NEVER) or not request.path.startswith("/api/"):
            return response
        return super().process_response(request, response)
