"""
Réglages Django de PocketManager.

Tous les secrets et réglages d'environnement viennent de variables d'environnement
(fichier .env en développement, jamais commité). Par défaut, tout est sûr :
DEBUG désactivé, cookies sécurisés, en-têtes de sécurité actifs.
"""

import os
import urllib.parse
from datetime import timedelta
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(name: str, default: str | None = None, *, required: bool = False) -> str:
    value = os.environ.get(name, default)
    if required and not value:
        raise ImproperlyConfigured(f"Variable d'environnement manquante : {name}")
    return value or ""


def env_bool(name: str, default: bool = False) -> bool:
    return env(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_list(name: str, default: str = "") -> list[str]:
    return [x.strip() for x in env(name, default).split(",") if x.strip()]


SECRET_KEY = env("DJANGO_SECRET_KEY", required=True)
DEBUG = env_bool("DJANGO_DEBUG", False)
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
# Sur Vercel (variable VERCEL=1), le backend tourne en fonctions à la demande : pas de processus permanent.
ON_VERCEL = bool(os.environ.get("VERCEL"))
if ON_VERCEL and os.environ.get("VERCEL_URL"):
    ALLOWED_HOSTS.append(os.environ["VERCEL_URL"])  # adresse propre à chaque déploiement (*.vercel.app)

if not DEBUG and len(SECRET_KEY) < 50:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY doit faire au moins 50 caractères en production.")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "accounts",
    "finance",
    "assistant",
    "notifications",
    "support",
    "growth",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "config.middleware.ApiGZipMiddleware",  # doit envelopper les réponses : juste après la sécurité
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# ---------------------------------------------------------------- Base de données

DATABASE_URL = env("DATABASE_URL", "")  # fournie par Neon via Vercel (connexion mutualisée, « pooler »)
if DATABASE_URL:
    _db = urllib.parse.urlparse(DATABASE_URL)
    _q = dict(urllib.parse.parse_qsl(_db.query))
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": _db.path.lstrip("/"),
            "USER": urllib.parse.unquote(_db.username or ""),
            "PASSWORD": urllib.parse.unquote(_db.password or ""),
            "HOST": _db.hostname,
            "PORT": str(_db.port or 5432),
            # Fonctions éphémères + pooler en mode transaction : pas de connexion gardée, pas de curseur serveur.
            "CONN_MAX_AGE": 0,
            "DISABLE_SERVER_SIDE_CURSORS": True,
            "OPTIONS": {"sslmode": _q.get("sslmode", "require")},
            "ATOMIC_REQUESTS": True,
        }
    }
elif env("DB_ENGINE", "postgresql") == "sqlite":
    # Uniquement pour un essai rapide sans PostgreSQL. Jamais en production.
    DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / "dev.sqlite3"}}
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": env("DB_NAME", "pocketmanager"),
            "USER": env("DB_USER", "pocketmanager"),
            "PASSWORD": env("DB_PASSWORD", required=True),
            "HOST": env("DB_HOST", "127.0.0.1"),
            "PORT": env("DB_PORT", "5432"),
            "CONN_MAX_AGE": 60,
            "OPTIONS": {"sslmode": env("DB_SSLMODE", "prefer")},
            "ATOMIC_REQUESTS": True,  # chaque requête API est une transaction : tout ou rien
        }
    }

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "accounts.User"

# ---------------------------------------------------------------- Mots de passe

PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# ---------------------------------------------------------------- Langue

LANGUAGE_CODE = "fr"
TIME_ZONE = "Africa/Douala"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# ---------------------------------------------------------------- Cache (limites de débit, alertes)
# En production, plusieurs processus doivent partager les mêmes compteurs : REDIS_URL=redis://127.0.0.1:6379/0
# Sans REDIS_URL (développement, tests), chaque processus garde ses compteurs en mémoire.

REDIS_URL = env("REDIS_URL", "")
if REDIS_URL:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": REDIS_URL, "KEY_PREFIX": "pm"}}
elif not DEBUG:
    # Production sans Redis (Vercel) : compteurs partagés dans PostgreSQL. Table créée par « manage.py createcachetable ».
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.db.DatabaseCache", "LOCATION": "pm_cache"}}
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "pocketmanager"}}

# ---------------------------------------------------------------- API

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["accounts.tokens.VersionedJWTAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated", "accounts.maintenance.NotInMaintenance"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["accounts.parsers.ObjectJSONParser"],
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.AnonRateThrottle", "rest_framework.throttling.UserRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "anon": env("THROTTLE_ANON", "60/min"),
        "user": env("THROTTLE_USER", "240/min"),
        # Points sensibles : limites serrées contre la force brute et l'envoi massif d'e-mails.
        "auth_login": env("THROTTLE_LOGIN", "10/min"),
        "auth_register": env("THROTTLE_REGISTER", "5/hour"),
        "auth_email": env("THROTTLE_EMAIL", "5/hour"),
        "auth_verify": env("THROTTLE_VERIFY", "20/hour"),
        "writes": env("THROTTLE_WRITES", "120/min"),
        "avatar": env("THROTTLE_AVATAR", "10/hour"),
        "kyc": env("THROTTLE_KYC", "20/hour"),
        "push": env("THROTTLE_PUSH", "30/hour"),
        "support": env("THROTTLE_SUPPORT", "20/hour"),
        "track": env("THROTTLE_TRACK", "120/hour"),
        "ai": env("THROTTLE_AI", "6/min"),
        "ai_public": env("THROTTLE_AI_PUBLIC", "5/hour"),
    },
    "EXCEPTION_HANDLER": "accounts.errors.exception_handler",
    "UNAUTHENTICATED_USER": None,
}

# Nombre de proxys de confiance devant Django (0 en local, 1 derrière Nginx).
# Sert au calcul de l'IP pour les limites : sans cela, X-Forwarded-For pourrait être falsifié.
NUM_PROXIES = int(env("NUM_PROXIES", "0"))
REST_FRAMEWORK["NUM_PROXIES"] = NUM_PROXIES

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(env("JWT_ACCESS_MINUTES", "10"))),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(env("JWT_REFRESH_DAYS", "14"))),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "ALGORITHM": "HS256",
    "SIGNING_KEY": env("JWT_SIGNING_KEY", SECRET_KEY),
    "AUDIENCE": "pocketmanager-api",
    "ISSUER": "pocketmanager",
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "sub",
    "AUTH_HEADER_TYPES": ("Bearer",),
    "LEEWAY": 5,
}

# Le jeton de rafraîchissement vit dans un cookie HttpOnly : inaccessible au JavaScript (XSS).
REFRESH_COOKIE_NAME = "pm_refresh"
REFRESH_COOKIE_PATH = "/api/v1/auth/"
REFRESH_COOKIE_SECURE = env_bool("REFRESH_COOKIE_SECURE", not DEBUG)
REFRESH_COOKIE_SAMESITE = "Strict"

# ---------------------------------------------------------------- Vérification d'e-mail

FRONTEND_URL = env("FRONTEND_URL", "http://localhost:5173").rstrip("/")
EMAIL_VERIFICATION_HOURS = int(env("EMAIL_VERIFICATION_HOURS", "24"))

EMAIL_BACKEND = env("EMAIL_BACKEND", "django.core.mail.backends.smtp.EmailBackend")
EMAIL_FILE_PATH = BASE_DIR / "sent_emails"  # utilisé par le backend « filebased » en développement
EMAIL_HOST = env("EMAIL_HOST", "localhost")
EMAIL_PORT = int(env("EMAIL_PORT", "587"))
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD", "")
# Port 587 : STARTTLS (EMAIL_USE_TLS=true). Port 465 : TLS direct (EMAIL_USE_SSL=true, EMAIL_USE_TLS=false).
EMAIL_USE_SSL = env_bool("EMAIL_USE_SSL", False)
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", not EMAIL_USE_SSL)
if EMAIL_USE_SSL and EMAIL_USE_TLS:
    raise ImproperlyConfigured("EMAIL_USE_SSL et EMAIL_USE_TLS s'excluent : choisissez l'un des deux.")
EMAIL_TIMEOUT = 10
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", "PocketManager <no-reply@pocketmanager.local>")
EMAIL_REPLY_TO = env("EMAIL_REPLY_TO", "")  # adresse lue par un humain (support) ; vide = pas de Reply-To

# Clé de chiffrement des pièces d'identité (KYC) : 32 octets en base64. Vide : dérivée de SECRET_KEY.
# Changer cette clé (ou SECRET_KEY sans elle) rend les documents déjà reçus illisibles.
KYC_ENCRYPTION_KEY = env("KYC_ENCRYPTION_KEY", "")

# Notifications push (Web Push, clés VAPID créées par « manage.py generer_cles_push »). Vides : push désactivé.
VAPID_PUBLIC_KEY = env("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = env("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = env("VAPID_SUBJECT", "mailto:support@pocketmanager.shop")
# Secret des tâches planifiées (Vercel Cron l'envoie en « Authorization: Bearer … » ; n8n aussi). Vide : point fermé.
CRON_SECRET = env("CRON_SECRET", "")

# Espace Admin : double authentification obligatoire pour l'équipe. Désactivée seulement pendant les tests
# automatiques (sauf ceux qui la vérifient, via override_settings).
TESTING = len(__import__("sys").argv) > 1 and __import__("sys").argv[1] == "test"
ADMIN_REQUIRE_MFA = env_bool("ADMIN_REQUIRE_MFA", not TESTING)

# Envoi hors de la requête : la réponse de l'API ne dépend plus du serveur SMTP, et son temps
# de réponse ne révèle plus si une adresse est inscrite (« mot de passe oublié », inscription).
# Sur Vercel, un fil d'exécution lancé après la réponse peut être gelé : l'e-mail part donc pendant la requête,
# et AUTH_MIN_RESPONSE_SECONDS donne une durée de réponse fixe aux pages qui pourraient trahir un compte.
EMAIL_ASYNC = env_bool("EMAIL_ASYNC", not ON_VERCEL)
AUTH_MIN_RESPONSE_SECONDS = float(env("AUTH_MIN_RESPONSE_SECONDS", "0" if EMAIL_ASYNC else "2.5"))
if not DEBUG and DEFAULT_FROM_EMAIL.rstrip(">").endswith(".local"):
    raise ImproperlyConfigured("En production, DEFAULT_FROM_EMAIL doit utiliser votre domaine vérifié (ex. no-reply@pocketmanager.shop).")
if not DEBUG and EMAIL_BACKEND.endswith(("DevMailboxBackend", "filebased.EmailBackend", "console.EmailBackend", "locmem.EmailBackend")):
    raise ImproperlyConfigured("En production, les e-mails doivent vraiment partir : configurez EMAIL_BACKEND en SMTP.")

# ---------------------------------------------------------------- CORS et CSRF

CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS", "http://localhost:5173")
CORS_ALLOW_CREDENTIALS = True  # pour le cookie de rafraîchissement
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS", "http://localhost:5173")

# ---------------------------------------------------------------- En-têtes et cookies

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", not DEBUG)
SECURE_HSTS_SECONDS = int(env("SECURE_HSTS_SECONDS", "0" if DEBUG else "31536000"))
SECURE_HSTS_INCLUDE_SUBDOMAINS = not DEBUG
SECURE_HSTS_PRELOAD = not DEBUG
if NUM_PROXIES:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024  # 1 Mo par requête JSON
FILE_UPLOAD_MAX_MEMORY_SIZE = 4 * 1024 * 1024  # photo de profil : 3 Mo acceptés, contrôlés dans la vue

# ---------------------------------------------------------------- Journaux (sans données financières ni secrets)

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {
        "pocketmanager.security": {"handlers": ["console"], "level": "INFO"},
        "django.security": {"handlers": ["console"], "level": "WARNING"},
    },
}
ADMIN_URL = env("DJANGO_ADMIN_URL", "")

# ---------------------------------------------------------------- Pocket AI (fournisseur au format OpenAI)

AI_BASE_URL = env("AI_BASE_URL", "https://api.mistral.ai/v1")
AI_MODEL = env("AI_MODEL", "mistral-small-latest")
AI_API_KEY = env("AI_API_KEY", "")
AI_TIMEOUT = float(env("AI_TIMEOUT", "30"))
AI_MAX_TOKENS = int(env("AI_MAX_TOKENS", "500"))
AI_REASONING_EFFORT = env("AI_REASONING_EFFORT", "")  # « low » pour gpt-oss ; vide pour Mistral
