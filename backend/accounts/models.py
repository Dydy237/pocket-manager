"""Comptes, jetons de vérification d'e-mail et journal de sécurité."""

import hashlib
import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone


def normalize_email(email: str) -> str:
    """Une adresse = une seule forme : sans espaces, en minuscules."""
    return (email or "").strip().lower()


class UserManager(BaseUserManager):
    use_in_migrations = True

    def create_user(self, email, password, **extra):
        if not email:
            raise ValueError("L'adresse e-mail est obligatoire.")
        user = self.model(email=normalize_email(email), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password, **extra):
        extra.update(is_staff=True, is_superuser=True, is_email_verified=True, email_verified_at=timezone.now())
        return self.create_user(email, password, **extra)

    def get_by_natural_key(self, email):
        return self.get(email=normalize_email(email))


class User(AbstractBaseUser, PermissionsMixin):
    class Currency(models.TextChoices):
        XAF = "XAF", "Franc CFA (CEMAC)"
        XOF = "XOF", "Franc CFA (UEMOA)"
        EUR = "EUR", "Euro"
        USD = "USD", "Dollar américain"

    # UUID : les identifiants ne se devinent pas (pas d'énumération par /users/1, /users/2…).
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField("adresse e-mail", max_length=254, unique=True)
    name = models.CharField("nom", max_length=120)
    currency = models.CharField(max_length=3, choices=Currency.choices, default=Currency.XAF)
    is_email_verified = models.BooleanField(default=False)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    date_joined = models.DateTimeField(default=timezone.now)

    objects = UserManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = ["name"]

    class Meta:
        db_table = "users"
        constraints = [models.UniqueConstraint(Lower("email"), name="users_email_ci_unique")]

    def __str__(self):
        return self.email

    def save(self, *args, **kwargs):
        self.email = normalize_email(self.email)
        super().save(*args, **kwargs)


class EmailVerificationToken(models.Model):
    """Jeton à usage unique. Seule son empreinte SHA-256 est stockée : une fuite de la base ne donne aucun lien valide."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="verification_tokens")
    token_hash = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "email_verification_tokens"
        indexes = [models.Index(fields=["user", "used_at"])]

    @staticmethod
    def hash(raw: str) -> str:
        return hashlib.sha256(raw.encode()).hexdigest()

    @classmethod
    def issue(cls, user) -> str:
        """Invalide les anciens jetons de l'utilisateur et en crée un nouveau. Renvoie le jeton en clair, une seule fois."""
        now = timezone.now()
        cls.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
        raw = secrets.token_urlsafe(32)
        cls.objects.create(user=user, token_hash=cls.hash(raw), expires_at=now + timedelta(hours=settings.EMAIL_VERIFICATION_HOURS))
        return raw

    @property
    def is_usable(self) -> bool:
        return self.used_at is None and self.expires_at > timezone.now()


class SecurityEvent(models.Model):
    """Journal d'audit des opérations sensibles. Jamais de mot de passe, de jeton ni de donnée financière."""

    class Kind(models.TextChoices):
        REGISTER = "register"
        VERIFY_SENT = "verify_sent"
        VERIFIED = "verified"
        LOGIN_OK = "login_ok"
        LOGIN_FAIL = "login_fail"
        LOGIN_UNVERIFIED = "login_unverified"
        LOGOUT = "logout"
        REFRESH_REUSE = "refresh_reuse"

    kind = models.CharField(max_length=32, choices=Kind.choices)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    ip = models.GenericIPAddressField(null=True, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "security_events"
        indexes = [models.Index(fields=["kind", "at"])]
        ordering = ["-at"]
