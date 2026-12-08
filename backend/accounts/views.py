"""
Authentification : inscription, vérification d'e-mail, connexion JWT, rafraîchissement, déconnexion.

Principes :
- réponses identiques que l'adresse existe ou non (pas d'énumération des comptes) ;
- jeton d'accès court (dans la réponse JSON, gardé en mémoire par le client) ;
- jeton de rafraîchissement dans un cookie HttpOnly, SameSite=Strict, tourné à chaque usage,
  et sa réutilisation après rotation révoque toutes les sessions (signe de vol) ;
- connexion refusée tant que l'adresse n'est pas confirmée.
"""

import functools
import logging
import time

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.hashers import make_password
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import BaseThrottle, ScopedRateThrottle, SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings as jwt_settings
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from . import devices, emails, maintenance, referrals
from .models import DeviceSession, EmailVerificationToken, PasswordResetToken, PlatformConfig, SecurityEvent, User
from .serializers import EmailSerializer, LoginSerializer, RegisterSerializer, TokenSerializer, UserSerializer
from .tokens import end_all_sessions, issue, version_ok

log = logging.getLogger("pocketmanager.security")
def fixed_duration(view_method):
    """Réponse jamais plus rapide que AUTH_MIN_RESPONSE_SECONDS.

    Quand l'e-mail part pendant la requête (Vercel), une adresse inscrite répondrait plus lentement
    qu'une inconnue : on aligne toutes les réponses sur la même durée pour ne rien trahir.
    """

    @functools.wraps(view_method)
    def wrapper(self, request, *args, **kwargs):
        start = time.monotonic()
        try:
            return view_method(self, request, *args, **kwargs)
        finally:
            remaining = settings.AUTH_MIN_RESPONSE_SECONDS - (time.monotonic() - start)
            if remaining > 0:
                time.sleep(remaining)

    return wrapper


GENERIC_SENT = "Si cette adresse peut recevoir un e-mail, un message vient de lui être envoyé. Pensez à regarder vos courriers indésirables."
BAD_LOGIN = "E-mail ou mot de passe incorrect."
# Empreinte factice : un e-mail inconnu coûte le même temps de calcul qu'un vrai, pour ne rien trahir par la durée.
DUMMY_HASH = make_password("pocketmanager-dummy-password")


def client_ip(request):
    return BaseThrottle().get_ident(request)


def touch_last_seen(user, force=False):
    """Date de dernière visite : à chaque connexion, et au plus une fois par quart d'heure quand la session se renouvelle."""
    now = timezone.now()
    if force or not user.last_login or (now - user.last_login).total_seconds() > 900:
        User.objects.filter(pk=user.pk).update(last_login=now)
        user.last_login = now


def record(kind, request, user=None, detail=""):
    SecurityEvent.objects.create(kind=kind, user=user, ip=client_ip(request), detail=detail[:200])


class LoginEmailThrottle(SimpleRateThrottle):
    """Limite par adresse visée : freine la force brute répartie sur beaucoup d'IP."""

    scope = "auth_login_email"
    rate = "20/hour"

    def get_cache_key(self, request, view):
        email = str(request.data.get("email", "")).strip().lower() if hasattr(request, "data") else ""
        return self.cache_format % {"scope": self.scope, "ident": email} if email else None


class RequireAppHeader:
    """Les points utilisant le cookie exigent un en-tête que seul notre front ajoute (défense CSRF en plus de SameSite)."""

    def check(self, request):
        return request.headers.get("X-Requested-With") == "PocketManager"


def set_refresh_cookie(response, refresh: RefreshToken):
    response.set_cookie(
        settings.REFRESH_COOKIE_NAME,
        str(refresh),
        max_age=int(jwt_settings.REFRESH_TOKEN_LIFETIME.total_seconds()),
        path=settings.REFRESH_COOKIE_PATH,
        secure=settings.REFRESH_COOKIE_SECURE,
        httponly=True,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
    )


def clear_refresh_cookie(response):
    response.delete_cookie(settings.REFRESH_COOKIE_NAME, path=settings.REFRESH_COOKIE_PATH, samesite=settings.REFRESH_COOKIE_SAMESITE)


def revoke_all(user):
    for t in OutstandingToken.objects.filter(user=user):
        BlacklistedToken.objects.get_or_create(token=t)


class RegisterView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_register"

    @fixed_duration
    def post(self, request):
        msg = maintenance.blocked(None)
        if msg:
            return maintenance.blocked_response(msg)
        if not PlatformConfig.get().registration_open:
            return Response({"detail": "Les inscriptions sont fermées pour le moment. Revenez bientôt.", "code": "registration_closed"}, status=status.HTTP_403_FORBIDDEN)
        s = RegisterSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        data = s.validated_data
        existing = User.objects.filter(email=data["email"]).first()
        if existing is None:
            with transaction.atomic():
                user = User.objects.create_user(email=data["email"], password=data["password"], name=data["name"], language=data.get("lang", "fr"))
                raw = EmailVerificationToken.issue(user)
                referrals.attach(user, data.get("ref", ""), client_ip(request))
            emails.send_verification(user, raw)
            record(SecurityEvent.Kind.REGISTER, request, user)
        else:
            make_password(data["password"])  # même coût de calcul que la création
            if existing.is_email_verified:
                emails.send_already_registered(existing)
            elif existing.is_active:
                emails.send_verification(existing, EmailVerificationToken.issue(existing))
            log.info("Inscription demandée sur une adresse existante")
        return Response({"detail": GENERIC_SENT}, status=status.HTTP_201_CREATED)


class VerifyEmailView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_verify"

    def post(self, request):
        s = TokenSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        invalid = Response({"detail": "Ce lien n’est plus valable. Demandez un nouvel e-mail de confirmation.", "code": "invalid_token"}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            tok = (
                EmailVerificationToken.objects.select_for_update()
                .select_related("user")
                .filter(token_hash=EmailVerificationToken.hash(s.validated_data["token"]))
                .first()
            )
            if tok is not None and tok.user.is_active and tok.user.is_email_verified:
                # Lien d'un compte déjà activé (deuxième clic, ou e-mail plus ancien) : on le dit simplement.
                return Response({"detail": "Votre compte est déjà activé. Vous pouvez vous connecter.", "code": "already_verified"})
            if tok is None or not tok.is_usable or not tok.user.is_active:
                return invalid
            now = timezone.now()
            user = tok.user
            # Le compte est activé : tous ses liens de vérification deviennent inutilisables.
            EmailVerificationToken.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
            first_time = not user.is_email_verified
            if first_time:
                user.is_email_verified = True
                user.email_verified_at = now
                user.save(update_fields=["is_email_verified", "email_verified_at"])
        if first_time:
            referrals.mark_earned(user)
            emails.send_activated(user)
            record(SecurityEvent.Kind.VERIFIED, request, user)
        return Response({"detail": "Adresse confirmée : votre compte est activé. Vous pouvez vous connecter."})


class ResendVerificationView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_email"

    @fixed_duration
    def post(self, request):
        s = EmailSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        user = User.objects.filter(email=s.validated_data["email"], is_active=True, is_email_verified=False).first()
        if user:
            emails.send_verification(user, EmailVerificationToken.issue(user))
            record(SecurityEvent.Kind.VERIFY_SENT, request, user)
        return Response({"detail": GENERIC_SENT})


class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle, LoginEmailThrottle]
    throttle_scope = "auth_login"

    def post(self, request):
        s = LoginSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        email, password = s.validated_data["email"], s.validated_data["password"]
        user = authenticate(request, email=email, password=password)
        if user is None:
            target = User.objects.filter(email=email, is_active=True).first()
            if target is None:
                from django.contrib.auth.hashers import check_password

                check_password(password, DUMMY_HASH)
            else:
                devices.count_failure(target)
            record(SecurityEvent.Kind.LOGIN_FAIL, request)
            return Response({"detail": BAD_LOGIN, "code": "invalid_credentials"}, status=status.HTTP_401_UNAUTHORIZED)
        if not user.is_email_verified:
            record(SecurityEvent.Kind.LOGIN_UNVERIFIED, request, user)
            return Response(
                {"detail": "Confirmez d’abord votre adresse e-mail grâce au lien reçu. Vous pouvez en demander un nouveau.", "code": "email_not_verified"},
                status=status.HTTP_403_FORBIDDEN,
            )
        msg = maintenance.blocked(user)
        if msg:
            return maintenance.blocked_response(msg)
        from . import mfa

        if mfa.enabled(user):
            # Mot de passe correct : il faut encore le code de l'application d'authentification.
            return Response({"detail": "Entrez le code à 6 chiffres de votre application d’authentification.", "code": "otp_required", "ticket": mfa.issue_ticket(user)}, status=status.HTTP_403_FORBIDDEN)
        return finish_login(user, request)


def finish_login(user, request):
    """Ouvre la session : appareil, jetons, cookie, journal. Appelée après le mot de passe (et le code si 2FA)."""
    # Connexion depuis la page anglaise : l'app s'ouvre en anglais. Jamais l'inverse automatiquement
    # (un ancien lien vers la page française ne doit pas remettre un compte anglais en français).
    if str(request.data.get("lang", "")) == "en" and user.language != "en":
        User.objects.filter(pk=user.pk).update(language="en")
        user.language = "en"
    refresh = issue(user, devices.open_device(user, request))
    touch_last_seen(user, force=True)
    record(SecurityEvent.Kind.LOGIN_OK, request, user)
    response = Response({"access": str(refresh.access_token), "user": UserSerializer(user).data})
    set_refresh_cookie(response, refresh)
    return response


class RefreshView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request):
        if not RequireAppHeader().check(request):
            return Response({"detail": "Requête refusée.", "code": "forbidden"}, status=status.HTTP_403_FORBIDDEN)
        raw = request.COOKIES.get(settings.REFRESH_COOKIE_NAME)
        expired = Response({"detail": "Session expirée. Reconnectez-vous.", "code": "session_expired"}, status=status.HTTP_401_UNAUTHORIZED)
        if not raw:
            return expired
        try:
            old = RefreshToken(raw)
        except TokenError:
            self._detect_reuse(raw, request)
            clear_refresh_cookie(expired)
            return expired
        user = User.objects.filter(id=old.get(jwt_settings.USER_ID_CLAIM), is_active=True, is_email_verified=True).first()
        if user is None or not version_ok(user, old):
            clear_refresh_cookie(expired)
            return expired
        device = DeviceSession.objects.filter(pk=old.get("dev"), user=user).first() if old.get("dev") else None
        if old.get("dev") and (device is None or device.revoked_at):
            clear_refresh_cookie(expired)  # cet appareil a été déconnecté depuis un autre
            return expired
        if device is None:  # session ouverte avant la liste des appareils : on la rattache à un appareil
            device = devices.open_device(user, request, alert=False)
        devices.touch(device)
        with transaction.atomic():
            old.blacklist()
            new = issue(user, device)
        touch_last_seen(user)  # rouvrir l'application compte comme une visite
        response = Response({"access": str(new.access_token)})
        set_refresh_cookie(response, new)
        return response

    @staticmethod
    def _detect_reuse(raw, request):
        """Un jeton valide mais déjà tourné qui revient = il a été copié. On coupe toutes les sessions du compte."""
        from rest_framework_simplejwt.backends import TokenBackend

        backend = TokenBackend(jwt_settings.ALGORITHM, jwt_settings.SIGNING_KEY, audience=jwt_settings.AUDIENCE, issuer=jwt_settings.ISSUER, leeway=jwt_settings.LEEWAY)
        try:
            payload = backend.decode(raw, verify=True)
        except Exception:
            return
        if payload.get("token_type") != "refresh":
            return
        if BlacklistedToken.objects.filter(token__jti=payload.get("jti")).exists():
            user = User.objects.filter(id=payload.get(jwt_settings.USER_ID_CLAIM)).first()
            if user:
                end_all_sessions(user)  # jetons d’accès compris
                record(SecurityEvent.Kind.REFRESH_REUSE, request, user)
                log.warning("Réutilisation d'un jeton de rafraîchissement : toutes les sessions révoquées")


class LogoutView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        if not RequireAppHeader().check(request):
            return Response({"detail": "Requête refusée.", "code": "forbidden"}, status=status.HTTP_403_FORBIDDEN)
        raw = request.COOKIES.get(settings.REFRESH_COOKIE_NAME)
        if raw:
            try:
                t = RefreshToken(raw)
                t.blacklist()
                if t.get("dev"):
                    DeviceSession.objects.filter(pk=t["dev"]).update(revoked_at=timezone.now())
                record(SecurityEvent.Kind.LOGOUT, request, User.objects.filter(id=t.get(jwt_settings.USER_ID_CLAIM)).first())
            except TokenError:
                pass
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_refresh_cookie(response)
        return response


class MeView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "writes"

    def get(self, request):
        return Response(UserSerializer(request.user).data)

    def patch(self, request):
        s = UserSerializer(request.user, data=request.data, partial=True)  # seuls les champs modifiables passent
        s.is_valid(raise_exception=True)
        s.save()
        return Response(s.data)

    def delete(self, request):
        """Suppression définitive du compte et de toutes ses données. Le mot de passe est exigé."""
        if not request.user.check_password(str(request.data.get("password", ""))):
            return Response({"detail": "Mot de passe incorrect.", "code": "invalid_password"}, status=status.HTTP_400_BAD_REQUEST)
        from finance.models import Transaction, Transfer

        with transaction.atomic():
            revoke_all(request.user)
            # les opérations d'abord (elles protègent les portefeuilles), puis le compte et tout le reste en cascade
            Transaction.objects.filter(user=request.user).delete()
            Transfer.objects.filter(user=request.user).delete()
            request.user.delete()
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_refresh_cookie(response)
        return response


class PasswordChangeView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_login"

    def post(self, request):
        user = request.user
        current = str(request.data.get("current_password", ""))
        new = str(request.data.get("new_password", ""))
        if not user.check_password(current):
            return Response({"detail": "Mot de passe actuel incorrect.", "code": "invalid_password"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            from django.contrib.auth import password_validation

            password_validation.validate_password(new, user=user)
        except Exception as e:
            return Response({"detail": " ".join(getattr(e, "messages", [str(e)])), "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
        user.set_password(new)
        user.save(update_fields=["password"])
        end_all_sessions(user)  # tous les appareils, y compris leurs jetons d'accès en cours
        emails.send_password_changed(user)
        refresh = issue(user, devices.open_device(user, request, alert=False))
        response = Response({"detail": "Mot de passe changé. Vos autres appareils ont été déconnectés.", "access": str(refresh.access_token)})
        set_refresh_cookie(response, refresh)
        return response


class LogoutAllView(APIView):
    """Se déconnecter de tous les appareils (téléphone perdu, ordinateur partagé…)."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        end_all_sessions(request.user)
        record(SecurityEvent.Kind.LOGOUT, request, request.user, "déconnexion de tous les appareils")
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_refresh_cookie(response)
        return response


class PasswordResetRequestView(APIView):
    """Mot de passe oublié : même réponse que l'adresse existe ou non."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_email"

    @fixed_duration
    def post(self, request):
        s = EmailSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        user = User.objects.filter(email=s.validated_data["email"], is_active=True, is_email_verified=True).first()
        if user:
            emails.send_reset(user, PasswordResetToken.issue(user))
            record(SecurityEvent.Kind.RESET_SENT, request, user)
        return Response({"detail": GENERIC_SENT})


class PasswordResetConfirmView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth_verify"

    def post(self, request):
        from django.contrib.auth import password_validation

        raw = request.data.get("token")
        password = request.data.get("password")
        if not isinstance(raw, str) or not isinstance(password, str) or not 20 <= len(raw) <= 128 or len(password) > 128:
            return Response({"detail": "Lien ou mot de passe invalide.", "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            tok = PasswordResetToken.objects.select_for_update().select_related("user").filter(token_hash=EmailVerificationToken.hash(raw)).first()
            if tok is None or not tok.is_usable or not tok.user.is_active:
                return Response({"detail": "Ce lien n’est plus valable. Demandez-en un nouveau.", "code": "invalid_token"}, status=status.HTTP_400_BAD_REQUEST)
            user = tok.user
            try:
                password_validation.validate_password(password, user=user)
            except Exception as e:
                msgs = list(getattr(e, "messages", [str(e)]))
                return Response({"detail": " ".join(msgs), "code": "invalid", "fields": {"password": msgs}}, status=status.HTTP_400_BAD_REQUEST)
            user.set_password(password)
            user.save(update_fields=["password"])
            PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(used_at=timezone.now())
            end_all_sessions(user)
        emails.send_password_changed(user)
        record(SecurityEvent.Kind.RESET_DONE, request, user)
        return Response({"detail": "Mot de passe changé. Vous pouvez vous connecter avec le nouveau."})


class PlatformStatus(APIView):
    """État public de la plateforme, lu par les pages d'accueil, de connexion et d'inscription."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        cfg = PlatformConfig.get()
        return Response({
            "maintenance": cfg.maintenance,
            "message": maintenance.message(cfg) if cfg.maintenance else "",
            "until": cfg.maintenance_until.isoformat() if cfg.maintenance and cfg.maintenance_until else None,
            "resume": maintenance.resume_text(cfg) if cfg.maintenance else "",
            "registrationOpen": cfg.registration_open,
        })
