"""
API de l'espace administrateur. Réservée aux comptes is_staff (vérifiés côté serveur, pas seulement masqués
dans l'interface). Aucune donnée financière d'un utilisateur n'y est exposée : ni transactions, ni soldes.
Chaque action est inscrite au journal d'audit.
"""

from datetime import timedelta

from django.db import transaction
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
        if not (u and u.is_authenticated and u.is_active and u.is_staff and u.is_email_verified):
            return False
        from django.conf import settings as dj

        from . import mfa

        if dj.ADMIN_REQUIRE_MFA and not mfa.enabled(u):
            from rest_framework.exceptions import PermissionDenied

            raise PermissionDenied("Activez d’abord la double authentification dans Paramètres : elle protège les pièces d’identité et les comptes.", code="mfa_required")
        return True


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
    return {"thresholds": [c.threshold_1, c.threshold_2, c.threshold_3], "aiDailyQuota": c.ai_daily_quota, "publicAiDailyLimit": c.public_ai_daily_limit, "aiProvider": c.ai_provider, "registrationOpen": c.registration_open, "maintenance": c.maintenance, "maintenanceMessage": c.maintenance_message, "referralBonus": c.referral_bonus,
            "maintenanceUntil": c.maintenance_until.isoformat() if c.maintenance_until else None, "reopenRegistration": c.reopen_registration}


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
        qs = User.objects.select_related("kyc").order_by("-date_joined")
        if q:
            qs = qs.filter(Q(email__icontains=q) | Q(name__icontains=q))
        if st == "active":
            qs = qs.filter(is_active=True, is_email_verified=True)
        elif st == "unverified":
            qs = qs.filter(is_email_verified=False)
        elif st == "suspended":
            qs = qs.filter(is_active=False)
        return Response([
            {"id": str(u.id), "email": u.email, "createdAt": u.date_joined.isoformat(), "lastSeen": u.last_login.isoformat() if u.last_login else None, "status": status_of(u), "isStaff": u.is_staff, "name": u.name, "kyc": getattr(getattr(u, "kyc", None), "status", "none")}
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
        was_maintenance = c.maintenance
        c.maintenance = bool(d.get("maintenance"))
        # Passer en maintenance ferme aussi les inscriptions. Elles restent fermées après la maintenance,
        # jusqu'à ce qu'un administrateur coche lui-même « Inscriptions ouvertes ».
        c.registration_open = False if (c.maintenance and not was_maintenance) else bool(d.get("registrationOpen"))
        msg = str(d.get("maintenanceMessage", c.maintenance_message) or "").strip()[:200]
        if any(ch in msg for ch in "<>"):
            raise S.RuleError("Message de maintenance invalide.")
        c.maintenance_message = msg
        c.reopen_registration = bool(d.get("reopenRegistration", c.reopen_registration))
        until = d.get("maintenanceUntil")
        if not c.maintenance or not until:
            c.maintenance_until = None
        else:
            from django.utils.dateparse import parse_datetime

            when = parse_datetime(str(until)) if isinstance(until, str) else None
            if when is None or timezone.is_naive(when):
                raise S.RuleError("Heure de fin invalide.")
            if not timezone.now() < when <= timezone.now() + timedelta(days=30):
                raise S.RuleError("La fin de la maintenance doit être dans le futur, et dans les 30 prochains jours.")
            c.maintenance_until = when
        try:
            bonus = int(d.get("referralBonus", c.referral_bonus))
        except (TypeError, ValueError):
            raise S.RuleError("Bonus de parrainage invalide.")
        if not 0 <= bonus <= 100000:
            raise S.RuleError("Le bonus de parrainage doit être entre 0 et 100 000 FCFA.")
        c.referral_bonus = bonus
        c.save()
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Configuration : seuils {t[0]}/{t[1]}/{t[2]}, IA {quota}/jour, maintenance {'activée' if c.maintenance else 'désactivée'}")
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


# ---------------------------------------------------------------- Actions sur un compte


def _user(pk):
    try:
        return User.objects.get(pk=pk)
    except Exception:
        raise S.NotFound()


class UserPasswordReset(AdminView):
    """L'admin ne choisit ni ne voit jamais le mot de passe : il coupe les sessions et envoie un lien
    de réinitialisation. L'utilisateur choisit lui-même son nouveau mot de passe."""

    def post(self, request, pk):
        u = _user(pk)
        if u.pk == request.user.pk:
            raise S.RuleError("Pour votre propre compte, utilisez Paramètres > Mot de passe.")
        if not u.is_active:
            raise S.RuleError("Réactivez d’abord ce compte.")
        from .models import PasswordResetToken
        from .tokens import end_all_sessions

        end_all_sessions(u)
        emails.send_reset(u, PasswordResetToken.issue(u))
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Réinitialisation envoyée : {u.email}")
        return Response({"detail": f"Lien de réinitialisation envoyé à {u.email}. Ses sessions sont fermées."})


class UserMessage(AdminView):
    """E-mail de l'équipe à un utilisateur. Le texte est échappé dans le gabarit ; les réponses vont au support."""

    def post(self, request, pk):
        u = _user(pk)
        subject = str(request.data.get("subject") or "").strip()
        body = str(request.data.get("body") or "").strip()
        if not 3 <= len(subject) <= 120 or "\n" in subject or "\r" in subject:
            raise S.RuleError("Objet : entre 3 et 120 caractères, sur une ligne.")
        if not 5 <= len(body) <= 3000:
            raise S.RuleError("Message : entre 5 et 3 000 caractères.")
        emails.send_admin_message(u, subject, body)
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Message envoyé à {u.email} : {subject}"[:200])
        return Response({"detail": f"Message envoyé à {u.email}."})


# ---------------------------------------------------------------- KYC


def kyc_row(k):
    return {
        "id": str(k.id), "email": k.user.email, "name": k.user.name, "city": k.city, "phone": k.phone, "phone2": k.phone_2,
        "status": k.status, "reason": k.rejection_reason, "submittedAt": k.submitted_at.isoformat(),
        "reviewedAt": k.reviewed_at.isoformat() if k.reviewed_at else None, "reviewer": k.reviewed_by.email if k.reviewed_by else None,
    }


class KycList(AdminView):
    def get(self, request):
        from .models import Kyc

        st = request.query_params.get("statut") or "pending"
        qs = Kyc.objects.select_related("user", "reviewed_by").order_by("submitted_at" if st == "pending" else "-submitted_at")
        if st in {"pending", "approved", "rejected"}:
            qs = qs.filter(status=st)
        counts = dict(Kyc.objects.values_list("status").annotate(n=Count("id")))
        return Response({"items": [kyc_row(k) for k in qs[:200]], "counts": {s: counts.get(s, 0) for s in ("pending", "approved", "rejected")}})


class KycDocumentImage(AdminView):
    """Pièce déchiffrée à la volée, jamais mise en cache. Chaque consultation est journalisée."""

    def get(self, request, pk, kind):
        from django.http import HttpResponse

        from . import kyc
        from .models import KycDocument

        doc = KycDocument.objects.select_related("kyc__user").filter(kyc_id=pk, kind=kind).first() if kind in KycDocument.Kind.values else None
        if doc is None:
            raise S.NotFound()
        try:
            data = kyc.decrypt(doc.data)
        except Exception:
            raise S.RuleError("Document illisible : la clé de chiffrement a changé.")
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Pièce KYC consultée ({kind}) : {doc.kyc.user.email}")
        r = HttpResponse(data, content_type="image/jpeg")
        r["Cache-Control"] = "no-store"
        r["Content-Security-Policy"] = "default-src 'none'; sandbox"
        r["Cross-Origin-Resource-Policy"] = "same-origin"
        return r


class KycDecision(AdminView):
    def post(self, request, pk):
        from .models import Kyc

        with transaction.atomic():
            k = Kyc.objects.select_for_update().select_related("user").filter(pk=pk).first() if _uuid(pk) else None
            if k is None:
                raise S.NotFound()
            if k.status != Kyc.Status.PENDING:
                raise S.RuleError("Ce dossier a déjà été traité.")
            approve = bool(request.data.get("approve"))
            reason = str(request.data.get("reason") or "").strip()[:200]
            if not approve and len(reason) < 5:
                raise S.RuleError("Indiquez la raison du refus : l’utilisateur la verra pour corriger son dossier.")
            k.status = Kyc.Status.APPROVED if approve else Kyc.Status.REJECTED
            k.rejection_reason = "" if approve else reason
            k.reviewed_at, k.reviewed_by = timezone.now(), request.user
            k.save()
        emails.send_kyc_decision(k.user, approve, reason)
        from notifications.webpush import notify, say

        u = k.user
        notify(u, say(u, "Identité vérifiée", "Identity verified") if approve else say(u, "Dossier d’identité à compléter", "Identity file to complete"),
               say(u, "Vous aurez accès à la tontine dès son ouverture.", "You will have access to the tontine as soon as it opens.") if approve else reason,
               "/app.html#/tontine", "kyc")
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"KYC {'validé' if approve else 'refusé'} : {k.user.email}")
        return Response(kyc_row(k))


def _uuid(v) -> bool:
    import uuid

    try:
        uuid.UUID(str(v))
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------- Parrainage


class Referrals(AdminView):
    def get(self, request):
        from django.db.models import Sum

        from .models import Referral

        agg = Referral.objects.aggregate(n=Count("id"), earned=Count("id", filter=Q(status=Referral.Status.EARNED)), total=Sum("bonus", filter=Q(status=Referral.Status.EARNED)))
        flagged = Referral.objects.filter(status=Referral.Status.FLAGGED).select_related("referrer", "referee").order_by("created_at")[:100]
        top = (
            Referral.objects.filter(status=Referral.Status.EARNED).values("referrer__email")
            .annotate(n=Count("id"), total=Sum("bonus")).order_by("-n")[:20]
        )
        return Response({
            "flagged": [{"id": r.id, "referrer": r.referrer.email, "referee": r.referee.email, "reason": r.reason, "bonus": r.bonus, "date": r.created_at.isoformat()} for r in flagged],
            "invited": agg["n"] or 0, "confirmed": agg["earned"] or 0, "totalBonus": agg["total"] or 0,
            "bonus": PlatformConfig.get().referral_bonus,
            "top": [{"email": t["referrer__email"], "count": t["n"], "total": t["total"] or 0} for t in top],
        })


class ReferralDecision(AdminView):
    def post(self, request, pk):
        from .models import Referral

        ref = Referral.objects.select_related("referrer", "referee").filter(pk=pk, status=Referral.Status.FLAGGED).first() if str(pk).isdigit() else None
        if ref is None:
            raise S.NotFound()
        approve = bool(request.data.get("approve"))
        ref.status = Referral.Status.EARNED if approve else Referral.Status.CANCELLED
        ref.earned_at = timezone.now() if approve else None
        if not approve:
            ref.bonus = 0
        ref.save(update_fields=["status", "earned_at", "bonus"])
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Parrainage {'validé' if approve else 'annulé'} : {ref.referrer.email} -> {ref.referee.email}"[:200])
        return Response({"status": ref.status})


# ---------------------------------------------------------------- Notifications de l'équipe (cloche)


class AdminNotifications(AdminView):
    """Ce qui demande l'attention de l'équipe : calculé à la demande, rien n'est stocké."""

    def get(self, request):
        from datetime import timedelta

        from notifications.reminders import summary

        from .models import Kyc

        now = timezone.now()
        cfg = PlatformConfig.get()
        items = []
        pending = Kyc.objects.filter(status=Kyc.Status.PENDING)
        n = pending.count()
        if n:
            oldest = pending.order_by("submitted_at").values_list("submitted_at", flat=True).first()
            items.append({"id": f"kyc-{n}-{oldest:%Y%m%d%H%M}", "kind": "kyc", "title": f"{n} dossier{'s' if n > 1 else ''} KYC à examiner",
                          "text": "Les personnes attendent leur accès à la tontine.", "link": "#/admin/kyc", "date": oldest.isoformat(), "urgent": True})
        from support.models import Ticket

        from .models import Referral

        fl = Referral.objects.filter(status=Referral.Status.FLAGGED).count()
        if fl:
            items.append({"id": f"ref-flag-{fl}", "kind": "referral", "title": f"{fl} parrainage{'s' if fl > 1 else ''} à vérifier",
                          "text": "Bonus en attente de votre décision (même réseau, plafond du jour).", "link": "#/admin/parrainage", "date": timezone.now().isoformat(), "urgent": True})
        waiting = Ticket.objects.filter(status=Ticket.Status.OPEN)
        w = waiting.count()
        if w:
            last = waiting.order_by("-updated_at").values_list("updated_at", flat=True).first()
            items.append({"id": f"support-{w}-{last:%Y%m%d%H%M%S}", "kind": "support", "title": f"{w} message{'s' if w > 1 else ''} au support en attente",
                          "text": "Des utilisateurs attendent une réponse.", "link": "#/admin/support", "date": last.isoformat(), "urgent": True})
        if cfg.maintenance:
            items.append({"id": f"maint-{cfg.updated_at:%Y%m%d%H%M}", "kind": "system", "title": "Maintenance en cours",
                          "text": "Les utilisateurs ne peuvent ni se connecter ni s’inscrire.", "link": "#/admin/configuration", "date": cfg.updated_at.isoformat(), "urgent": True})
        elif not cfg.registration_open:
            items.append({"id": f"reg-{cfg.updated_at:%Y%m%d%H%M}", "kind": "system", "title": "Inscriptions fermées",
                          "text": "Rouvrez-les dans Configuration quand vous êtes prêt.", "link": "#/admin/configuration", "date": cfg.updated_at.isoformat(), "urgent": True})
        day = now - timedelta(days=1)
        signups = User.objects.filter(date_joined__gte=day).count()
        if signups:
            items.append({"id": f"signups-{now:%Y%m%d}-{signups}", "kind": "users", "title": f"{signups} inscription{'s' if signups > 1 else ''} en 24 heures",
                          "text": "Nouveaux comptes sur la plateforme.", "link": "#/admin/utilisateurs", "date": now.isoformat(), "urgent": False})
        fails = SecurityEvent.objects.filter(kind=SecurityEvent.Kind.REFRESH_REUSE, at__gte=day).count()
        if fails:
            items.append({"id": f"reuse-{now:%Y%m%d}-{fails}", "kind": "security", "title": f"{fails} réutilisation{'s' if fails > 1 else ''} de session suspecte",
                          "text": "Sessions coupées automatiquement. Voir le journal.", "link": "#/admin/journal", "date": now.isoformat(), "urgent": True})
        return Response({"items": items, "reminders": summary(7)})
