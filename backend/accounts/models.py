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
    language = models.CharField(max_length=2, choices=[("fr", "Français"), ("en", "English")], default="fr")  # e-mails, rappels
    theme = models.CharField(max_length=6, choices=[("system", "Système"), ("light", "Clair"), ("dark", "Sombre")], default="system")
    remind_entry = models.BooleanField(default=True)
    session_version = models.PositiveIntegerField(default=0)  # voir accounts/tokens.py
    referral_code = models.CharField(max_length=12, unique=True, null=True, blank=True)  # créé à la première demande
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

    MAX_ACTIVE = 3  # les liens des derniers e-mails restent valables : cliquer un e-mail plus ancien marche aussi

    @classmethod
    def issue(cls, user) -> str:
        """Crée un nouveau jeton et renvoie sa valeur en clair, une seule fois.
        Les 3 jetons les plus récents restent utilisables ; les plus anciens sont retirés."""
        now = timezone.now()
        raw = secrets.token_urlsafe(32)
        cls.objects.create(user=user, token_hash=cls.hash(raw), expires_at=now + timedelta(hours=settings.EMAIL_VERIFICATION_HOURS))
        keep = cls.objects.filter(user=user, used_at__isnull=True).order_by("-created_at").values_list("id", flat=True)[: cls.MAX_ACTIVE]
        cls.objects.filter(user=user, used_at__isnull=True).exclude(id__in=list(keep)).update(used_at=now)
        return raw

    @property
    def is_usable(self) -> bool:
        return self.used_at is None and self.expires_at > timezone.now()


class PasswordResetToken(models.Model):
    """Lien de réinitialisation : usage unique, 1 heure, seule l'empreinte est stockée, un seul lien actif à la fois."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reset_tokens")
    token_hash = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "password_reset_tokens"

    @classmethod
    def issue(cls, user) -> str:
        now = timezone.now()
        cls.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
        raw = secrets.token_urlsafe(32)
        cls.objects.create(user=user, token_hash=EmailVerificationToken.hash(raw), expires_at=now + timedelta(hours=1))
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
        ADMIN_ACTION = "admin_action"
        RESET_SENT = "reset_sent"
        RESET_DONE = "reset_done"
        AVATAR = "avatar"
        KYC = "kyc"
        MFA = "mfa"

    kind = models.CharField(max_length=32, choices=Kind.choices)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    ip = models.GenericIPAddressField(null=True, blank=True)
    detail = models.CharField(max_length=200, blank=True)  # jamais de secret ni de donnée financière
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "security_events"
        indexes = [models.Index(fields=["kind", "at"])]
        ordering = ["-at"]


class DeviceSession(models.Model):
    """Un appareil connecté (une connexion réussie). Le révoquer coupe aussitôt ses jetons, accès compris."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="devices")
    label = models.CharField(max_length=80)  # « Chrome sur Android » : jamais l'en-tête brut
    ip = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "device_sessions"
        indexes = [models.Index(fields=["user", "revoked_at"])]
        ordering = ["-last_seen"]


class Avatar(models.Model):
    """Photo de profil, toujours ré-encodée par le serveur (WebP 256 px, sans métadonnées).
    Servie à une adresse aléatoire non devinable, changée à chaque nouvelle photo."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="avatar")
    data = models.BinaryField()
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "user_avatars"


class PlatformConfig(models.Model):
    """Réglages globaux modifiables par l'administrateur (une seule ligne)."""

    threshold_1 = models.PositiveSmallIntegerField(default=75)
    threshold_2 = models.PositiveSmallIntegerField(default=90)
    threshold_3 = models.PositiveSmallIntegerField(default=100)
    ai_daily_quota = models.PositiveSmallIntegerField(default=20)
    # Pocket AI sur le site public, sans compte : plafond pour toute la plateforme par jour (coût maîtrisé)
    public_ai_daily_limit = models.PositiveIntegerField(default=300)
    ai_provider = models.CharField(max_length=80, default="Modèle open source (à brancher)")
    registration_open = models.BooleanField(default=True)
    maintenance = models.BooleanField(default=False)
    maintenance_message = models.CharField(max_length=200, blank=True)  # vide : message par défaut
    # Fin programmée : à cette heure, la maintenance s'arrête seule (et les inscriptions rouvrent si demandé).
    maintenance_until = models.DateTimeField(null=True, blank=True)
    reopen_registration = models.BooleanField(default=True)
    referral_bonus = models.PositiveIntegerField(default=350)  # FCFA par filleul confirmé
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "platform_config"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(threshold_1__gt=0) & models.Q(threshold_1__lt=models.F("threshold_2")) & models.Q(threshold_2__lt=models.F("threshold_3")) & models.Q(threshold_3__lte=100),
                name="config_thresholds_increasing",
            )
        ]

    @classmethod
    def get(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        if obj.maintenance and obj.maintenance_until and obj.maintenance_until <= timezone.now():
            obj = cls._end_scheduled_maintenance(obj)
        return obj

    @classmethod
    def _end_scheduled_maintenance(cls, obj):
        """Fin programmée atteinte : vérifiée à chaque lecture de la configuration, donc à l'heure près,
        sans dépendre d'une tâche planifiée. La mise à jour conditionnelle évite un double passage."""
        changes = {"maintenance": False, "maintenance_until": None, "updated_at": timezone.now()}
        if obj.reopen_registration:
            changes["registration_open"] = True
        if cls.objects.filter(pk=obj.pk, maintenance=True, maintenance_until__lte=timezone.now()).update(**changes):
            SecurityEvent.objects.create(kind=SecurityEvent.Kind.ADMIN_ACTION, detail="Fin programmée de la maintenance : site rouvert" + (", inscriptions ouvertes" if obj.reopen_registration else ""))
        obj.refresh_from_db()
        return obj


def new_referral_code() -> str:
    """Code de parrainage court, lisible (sans 0/O ni 1/I), non devinable en série."""
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(8))


class Kyc(models.Model):
    """Vérification d'identité, exigée pour la tontine. Une seule fiche par utilisateur, renvoyable après un refus."""

    class Status(models.TextChoices):
        PENDING = "pending", "En cours d'examen"
        APPROVED = "approved", "Validée"
        REJECTED = "rejected", "Refusée"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="kyc")
    city = models.CharField(max_length=80)
    phone = models.CharField(max_length=20)
    phone_2 = models.CharField(max_length=20, blank=True)
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.PENDING)
    rejection_reason = models.CharField(max_length=200, blank=True)
    submitted_at = models.DateTimeField(default=timezone.now)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        db_table = "kyc_submissions"
        indexes = [models.Index(fields=["status", "submitted_at"])]


class KycDocument(models.Model):
    """Photo d'une pièce : ré-encodée (sans métadonnées) puis chiffrée (AES-GCM) avant d'entrer en base."""

    class Kind(models.TextChoices):
        ID_FRONT = "id_front", "CNI recto"
        ID_BACK = "id_back", "CNI verso"
        SELFIE = "selfie", "Photo du titulaire"

    kyc = models.ForeignKey(Kyc, on_delete=models.CASCADE, related_name="documents")
    kind = models.CharField(max_length=8, choices=Kind.choices)
    data = models.BinaryField()
    uploaded_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "kyc_documents"
        constraints = [models.UniqueConstraint(fields=["kyc", "kind"], name="kyc_document_unique_kind")]


class Referral(models.Model):
    """Parrainage : le filleul s'inscrit avec le code du parrain ; le bonus est gagné quand il confirme son e-mail.
    Le montant est figé au moment du gain. Il sera retirable quand les paiements Mobile Money seront ouverts."""

    class Status(models.TextChoices):
        PENDING = "pending", "En attente"
        EARNED = "earned", "Gagné"
        FLAGGED = "flagged", "En vérification"
        CANCELLED = "cancelled", "Annulé"

    referrer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="referrals")
    referee = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="referred_by")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    reason = models.CharField(max_length=120, blank=True)  # pourquoi l'équipe doit vérifier (même réseau, plafond…)
    bonus = models.PositiveIntegerField(default=0)  # FCFA
    created_at = models.DateTimeField(auto_now_add=True)
    earned_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "referrals"
        constraints = [models.CheckConstraint(condition=~models.Q(referrer=models.F("referee")), name="referral_not_self")]
        indexes = [models.Index(fields=["referrer", "status"])]


class UserMfa(models.Model):
    """Double authentification (TOTP, RFC 6238). Le secret est chiffré comme les pièces KYC ;
    les codes de secours ne sont gardés qu'en empreinte et ne servent qu'une fois."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="mfa")
    secret = models.BinaryField()
    confirmed = models.BooleanField(default=False)
    last_step = models.BigIntegerField(default=0)  # dernier pas de 30 s accepté : un code ne resert pas
    backup_hashes = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "user_mfa"
