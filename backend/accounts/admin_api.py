"""
API de l'espace administrateur. Réservée aux comptes is_staff (vérifiés côté serveur, pas seulement masqués
dans l'interface). Aucune donnée financière d'un utilisateur n'y est exposée : ni transactions, ni soldes.
Chaque action est inscrite au journal d'audit.
"""

from datetime import timedelta

from django.db.models import Count, Q
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from finance import services as S
from finance.models import Category

from . import emails
from .models import EmailVerificationToken, PlatformConfig, SecurityEvent, User
from .views import record, revoke_all


class IsPlatformAdmin(BasePermission):
    message = "Accès réservé à l’équipe PocketManager."

    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and u.is_active and u.is_staff and u.is_email_verified)


class AdminView(APIView):
    permission_classes = [IsPlatformAdmin]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "writes"

    def handle_exception(self, exc):
        if isinstance(exc, S.RuleError):
            return Response({"detail": str(exc), "code": "rule"}, status=400)
        if isinstance(exc, S.NotFound):
            return Response({"detail": "Introuvable.", "code": "not_found"}, status=404)
        return super().handle_exception(exc)


def status_of(u):
    return "suspended" if not u.is_active else ("unverified" if not u.is_email_verified else "active")


def audit_row(e):
    return {"id": e.id, "at": e.at.isoformat(), "actor": e.user.email if e.user else "anonyme", "action": e.get_kind_display(), "kind": e.kind, "target": e.detail}


def config_dict(c):
    return {"thresholds": [c.threshold_1, c.threshold_2, c.threshold_3], "aiDailyQuota": c.ai_daily_quota, "publicAiDailyLimit": c.public_ai_daily_limit, "aiProvider": c.ai_provider, "registrationOpen": c.registration_open, "maintenance": c.maintenance}


class Overview(AdminView):
    def get(self, request):
        now = timezone.now()
        since = now - timedelta(days=13)
        signups = dict(User.objects.filter(date_joined__date__gte=since.date()).annotate(d=TruncDate("date_joined")).values_list("d").annotate(c=Count("id")).values_list("d", "c"))
        days = [(since + timedelta(days=i)).date() for i in range(14)]
        return Response({
            "users": User.objects.count(),
            "active7": User.objects.filter(is_active=True, last_login__gte=now - timedelta(days=7)).count(),
            "unverified": User.objects.filter(is_email_verified=False).count(),
            "suspended": User.objects.filter(is_active=False).count(),
            "signupsDaily": [{"day": d.isoformat(), "count": signups.get(d, 0)} for d in days],
            "failedLogins24h": SecurityEvent.objects.filter(kind="login_fail", at__gte=now - timedelta(days=1)).count(),
            "audit": [audit_row(e) for e in SecurityEvent.objects.select_related("user")[:5]],
        })


class Users(AdminView):
    def get(self, request):
        q = (request.query_params.get("q") or "").replace("\x00", "").strip().lower()[:100]
        st = request.query_params.get("statut") or ""
        qs = User.objects.order_by("-date_joined")
        if q:
            qs = qs.filter(email__icontains=q)
        if st == "active":
            qs = qs.filter(is_active=True, is_email_verified=True)
        elif st == "unverified":
            qs = qs.filter(is_email_verified=False)
        elif st == "suspended":
            qs = qs.filter(is_active=False)
        return Response([
            {"id": str(u.id), "email": u.email, "createdAt": u.date_joined.isoformat(), "lastSeen": u.last_login.isoformat() if u.last_login else None, "status": status_of(u), "isStaff": u.is_staff}
            for u in qs[:500]
        ])


class UserStatus(AdminView):
    def post(self, request, pk):
        try:
            u = User.objects.get(pk=pk)
        except Exception:
            raise S.NotFound()
        if u.pk == request.user.pk:
            raise S.RuleError("Vous ne pouvez pas suspendre votre propre compte.")
        if u.is_staff:
            raise S.RuleError("Un compte de l’équipe ne se suspend pas d’ici.")
        active = bool(request.data.get("active"))
        u.is_active = active
        u.save(update_fields=["is_active"])
        if not active:
            from .tokens import end_all_sessions

            end_all_sessions(u)  # ses sessions sont coupées tout de suite, jetons d'accès compris
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"{'Compte réactivé' if active else 'Compte suspendu'} : {u.email}")
        return Response({"status": status_of(u)})


class UserResend(AdminView):
    def post(self, request, pk):
        try:
            u = User.objects.get(pk=pk, is_active=True, is_email_verified=False)
        except Exception:
            raise S.NotFound()
        emails.send_verification(u, EmailVerificationToken.issue(u))
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Vérification renvoyée : {u.email}")
        return Response({"detail": "E-mail de vérification renvoyé."})


class Activity(AdminView):
    def get(self, request):
        now = timezone.now()
        def seen(a, b):
            return User.objects.filter(last_login__gte=now - timedelta(days=b + 1), last_login__lt=now - timedelta(days=a)).count()
        return Response({"lastSeen": [
            {"label": "Aujourd’hui", "count": User.objects.filter(last_login__gte=now - timedelta(days=1)).count()},
            {"label": "1 à 7 jours", "count": seen(1, 7)},
            {"label": "8 à 30 jours", "count": seen(8, 30)},
            {"label": "Plus de 30 jours ou jamais", "count": User.objects.filter(Q(last_login__lt=now - timedelta(days=31)) | Q(last_login__isnull=True)).count()},
        ]})


class Audit(AdminView):
    def get(self, request):
        q = (request.query_params.get("q") or "").replace("\x00", "").strip()[:100]
        qs = SecurityEvent.objects.select_related("user")
        if q:
            qs = qs.filter(Q(user__email__icontains=q) | Q(detail__icontains=q) | Q(kind__icontains=q))
        return Response([audit_row(e) for e in qs[:300]])


class SystemCategories(AdminView):
    def get(self, request):
        return Response([{"id": str(c.id), "name": c.name, "kind": c.kind, "locked": c.locked} for c in Category.objects.filter(user__isnull=True).order_by("kind", "name")])

    def post(self, request):
        c = S.add_category(request.user, request.data, system=True)
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Catégorie système ajoutée : {c.name}")
        return Response({"id": str(c.id)}, status=status.HTTP_201_CREATED)


class SystemCategoryDetail(AdminView):
    def delete(self, request, pk):
        name = Category.objects.filter(pk=pk, user__isnull=True).values_list("name", flat=True).first() if len(str(pk)) == 36 else None
        S.delete_category(request.user, pk, system=True)
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Catégorie système supprimée : {name}")
        return Response(status=status.HTTP_204_NO_CONTENT)


class Config(AdminView):
    def get(self, request):
        return Response(config_dict(PlatformConfig.get()))

    def put(self, request):
        d = request.data
        try:
            t = [int(x) for x in d.get("thresholds", [])]
            quota = int(d.get("aiDailyQuota"))
        except (TypeError, ValueError):
            raise S.RuleError("Valeurs invalides.")
        if len(t) != 3 or not (0 < t[0] < t[1] < t[2] <= 100):
            raise S.RuleError("Les seuils doivent être croissants, entre 1 et 100 (par exemple 75, 90, 100).")
        if not 0 <= quota <= 500:
            raise S.RuleError("La limite Pocket AI doit être un nombre entier entre 0 et 500.")
        try:
            public_limit = int(d.get("publicAiDailyLimit", PlatformConfig.get().public_ai_daily_limit))
        except (TypeError, ValueError):
            raise S.RuleError("Valeurs invalides.")
        if not 0 <= public_limit <= 10000:
            raise S.RuleError("La limite du site public doit être entre 0 et 10 000 questions par jour.")
        provider = str(d.get("aiProvider") or "").strip()[:80]
        if any(ch in provider for ch in "<>"):
            raise S.RuleError("Nom de fournisseur invalide.")
        c = PlatformConfig.get()
        c.threshold_1, c.threshold_2, c.threshold_3 = t
        c.ai_daily_quota = quota
        c.public_ai_daily_limit = public_limit
        c.ai_provider = provider or c.ai_provider
        c.registration_open = bool(d.get("registrationOpen"))
        c.maintenance = bool(d.get("maintenance"))
        c.save()
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Configuration : seuils {t[0]}/{t[1]}/{t[2]}, IA {quota}/jour")
        return Response(config_dict(c))


class AIStats(AdminView):
    """Usage de Pocket AI : des nombres de questions seulement, jamais leur contenu."""

    def get(self, request):
        from django.conf import settings

        from assistant.models import PublicAIUsage
        from assistant.provider import configured
        from finance.models import AIMessage

        now = timezone.now()
        since = now - timedelta(days=13)
        q = AIMessage.objects.filter(role="user", created_at__date__gte=since.date())
        per_day = dict(q.annotate(d=TruncDate("created_at")).values_list("d").annotate(c=Count("id")).values_list("d", "c"))
        today = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
        top = (
            AIMessage.objects.filter(role="user", created_at__gte=today)
            .values("conversation__user__email").annotate(c=Count("id")).order_by("-c")[:5]
        )
        return Response({
            "configured": configured(),
            "model": settings.AI_MODEL,
            "daily": [{"day": (since + timedelta(days=i)).date().isoformat(), "count": per_day.get((since + timedelta(days=i)).date(), 0)} for i in range(14)],
            "today": AIMessage.objects.filter(role="user", created_at__gte=today).count(),
            "publicToday": getattr(PublicAIUsage.objects.filter(day=timezone.localdate()).first(), "count", 0),
            "top": [{"email": t["conversation__user__email"], "count": t["c"]} for t in top],
        })
