"""
Mesure d'audience interne, sans cookie et sans donnée personnelle conservée.

POST /api/v1/t/ {p: chemin, s: source} envoyé par les pages publiques (navigator.sendBeacon).
Pour compter les visiteurs distincts d'un jour, une empreinte jetable est calculée à partir de l'adresse IP,
du navigateur et d'un sel secret qui change chaque jour ; elle ne vit que dans le cache jusqu'au lendemain.
L'IP elle-même n'est jamais écrite. Les robots sont ignorés.

GET /api/v1/admin/growth/ : tableau de croissance pour l'équipe (audience, entonnoir, rétention, sources).
"""

import hashlib
import re
from datetime import datetime, time, timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import Count, Exists, F, OuterRef, Q, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.admin_api import AdminView
from accounts.models import Kyc, Referral, User
from accounts.views import client_ip
from finance.models import Transaction, Wallet

from .models import DailyVisit

PATHS = {"/", "/une-journee.html", "/budgets.html", "/pocket-ai.html", "/questions.html", "/commencer.html", "/inscription.html", "/connexion.html", "/conditions.html", "/confidentialite.html",
         "/en/", "/en/a-day.html", "/en/budgets.html", "/en/pocket-ai.html", "/en/faq.html", "/en/get-started.html", "/en/sign-up.html", "/en/sign-in.html", "/en/terms.html", "/en/privacy.html"}
BOT = re.compile(r"bot|crawl|spider|slurp|facebookexternalhit|whatsapp|preview|headless|lighthouse", re.I)
SOURCE = re.compile(r"^[a-z0-9.\-_]{1,60}$")


def _clean_source(raw) -> str:
    s = str(raw or "").strip().lower()[:60]
    s = s.removeprefix("www.")
    return s if SOURCE.match(s) else ""


class Track(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "track"

    def post(self, request):
        path = str(request.data.get("p") or "")[:60]
        if path in ("/index.html", "/en/index.html", "/en"):
            path = "/" if path == "/index.html" else "/en/"
        if path not in PATHS or BOT.search(request.headers.get("User-Agent", "")) or request.headers.get("Sec-GPC") == "1" or request.headers.get("DNT") == "1":
            return Response(status=status.HTTP_204_NO_CONTENT)
        source = _clean_source(request.data.get("s"))
        if source in ("pocketmanager.shop",):
            source = ""
        today = timezone.localdate()
        salt = hashlib.sha256(f"{settings.SECRET_KEY}:{today.isoformat()}".encode()).hexdigest()
        fp = hashlib.sha256(f"{salt}:{client_ip(request)}:{request.headers.get('User-Agent', '')}".encode()).hexdigest()[:20]
        new_visitor = cache.add(f"uv:{today:%Y%m%d}:{path}:{fp}", 1, 26 * 3600)
        for _ in range(2):
            try:
                with transaction.atomic():
                    DailyVisit.objects.get_or_create(day=today, path=path, source=source)
                break
            except IntegrityError:
                continue
        DailyVisit.objects.filter(day=today, path=path, source=source).update(views=F("views") + 1, visitors=F("visitors") + (1 if new_visitor else 0))
        return Response(status=status.HTTP_204_NO_CONTENT)


def _pct(a, b) -> int:
    return round(100 * a / b) if b else 0


class Growth(AdminView):
    def get(self, request):
        days = 30 if request.query_params.get("jours") != "7" else 7
        now = timezone.now()
        since_day = timezone.localdate() - timedelta(days=days - 1)
        since = now - timedelta(days=days)

        visits = DailyVisit.objects.filter(day__gte=since_day)
        by_day = {r["day"]: r for r in visits.values("day").annotate(v=Sum("visitors"), pv=Sum("views"))}
        signups_day = dict(User.objects.filter(date_joined__gte=since).annotate(d=TruncDate("date_joined")).values("d").annotate(n=Count("id")).values_list("d", "n"))
        daily = []
        for i in range(days):
            d = since_day + timedelta(days=i)
            daily.append({"day": d.isoformat(), "visitors": (by_day.get(d) or {}).get("v") or 0, "signups": signups_day.get(d, 0)})

        cohort = User.objects.filter(date_joined__gte=since, is_staff=False)
        has_wallet = Exists(Wallet.objects.filter(user=OuterRef("pk")))
        has_tx = Exists(Transaction.objects.filter(user=OuterRef("pk")))
        c = cohort.annotate(w=has_wallet, t=has_tx).aggregate(
            signups=Count("id"), verified=Count("id", filter=Q(is_email_verified=True)),
            wallet=Count("id", filter=Q(w=True)), tx=Count("id", filter=Q(t=True)),
        )
        landing = visits.filter(path="/").aggregate(v=Sum("visitors"))["v"] or 0
        total_visitors = visits.aggregate(v=Sum("visitors"))["v"] or 0
        funnel = [
            {"step": "Visiteurs (toutes pages)", "n": total_visitors},
            {"step": "Inscriptions", "n": c["signups"] or 0},
            {"step": "E-mail confirmé", "n": c["verified"] or 0},
            {"step": "Premier portefeuille", "n": c["wallet"] or 0},
            {"step": "Première opération", "n": c["tx"] or 0},
        ]

        # Rétention : parmi les inscrits assez anciens, combien sont revenus N jours ou plus après leur inscription.
        def retained(n):
            base = User.objects.filter(is_staff=False, is_email_verified=True, date_joined__lte=now - timedelta(days=n), date_joined__gte=now - timedelta(days=n + 60))
            total = base.count()
            back = base.filter(last_login__gte=F("date_joined") + timedelta(days=n)).count()
            return {"days": n, "cohort": total, "rate": _pct(back, total)}

        sources = list(visits.values("source").annotate(v=Sum("visitors")).order_by("-v")[:10])
        pages = list(visits.values("path").annotate(v=Sum("visitors"), pv=Sum("views")).order_by("-v")[:10])
        active7 = User.objects.filter(is_staff=False, last_login__gte=now - timedelta(days=7)).count()
        return Response({
            "days": days, "daily": daily,
            "kpi": {
                "visitors": total_visitors, "signups": c["signups"] or 0, "conversion": _pct(c["signups"] or 0, landing or total_visitors),
                "activation": _pct(c["tx"] or 0, c["verified"] or 0), "active7": active7,
                "users": User.objects.filter(is_staff=False, is_active=True, is_email_verified=True).count(),
                "referralSignups": Referral.objects.filter(created_at__gte=since).count(),
                "kycSubmitted": Kyc.objects.filter(submitted_at__gte=since).count(),
            },
            "funnel": funnel,
            "retention": [retained(1), retained(7), retained(30)],
            "sources": [{"source": s["source"] or "Accès direct", "visitors": s["v"] or 0} for s in sources],
            "pages": [{"path": p["path"], "visitors": p["v"] or 0, "views": p["pv"] or 0} for p in pages],
        })


class GrowthExport(AdminView):
    """Export pour le classeur Excel de pilotage : une ligne par jour (ou par jour et provenance).
    CSV en UTF-8 avec BOM et séparateur « ; », comme l'attend Excel en français."""

    COLUMNS = ["Date", "Visiteurs", "Pages vues", "Inscriptions", "E-mails confirmés", "Activations", "Utilisateurs actifs",
               "Opérations saisies", "Dossiers KYC", "Parrainages", "Messages support", "Relances envoyées", "Inscrits revenus après 7 jours"]

    def get(self, request):
        import csv
        import io

        from django.db.models import Min
        from django.http import HttpResponse

        from accounts.models import SecurityEvent
        from notifications.models import ReminderLog
        from support.models import Ticket

        try:
            days = max(7, min(int(request.query_params.get("jours", "90")), 730))
        except ValueError:
            days = 90
        kind = request.query_params.get("type", "jours")
        start = timezone.localdate() - timedelta(days=days - 1)
        since = timezone.make_aware(datetime.combine(start, time.min))
        buf = io.StringIO()
        buf.write("﻿")
        w = csv.writer(buf, delimiter=";")

        if kind == "sources":
            w.writerow(["Date", "Provenance", "Visiteurs", "Pages vues"])
            rows = DailyVisit.objects.filter(day__gte=start).values("day", "source").annotate(v=Sum("visitors"), pv=Sum("views")).order_by("day", "source")
            for r in rows:
                w.writerow([r["day"].isoformat(), r["source"] or "Accès direct", r["v"] or 0, r["pv"] or 0])
            name = "pocketmanager-provenances"
        else:
            def by_day(qs, field):
                return dict(qs.filter(**{f"{field}__gte": since}).annotate(d=TruncDate(field)).values("d").annotate(n=Count("id")).values_list("d", "n"))

            users = User.objects.filter(is_staff=False)
            visits = {r["day"]: r for r in DailyVisit.objects.filter(day__gte=start).values("day").annotate(v=Sum("visitors"), pv=Sum("views"))}
            signups = by_day(users, "date_joined")
            verified = by_day(users.exclude(email_verified_at=None), "email_verified_at")
            activations = {}  # jour de la toute première opération de chaque utilisateur
            for first in Transaction.objects.filter(user__is_staff=False).values("user").annotate(first=Min("created_at")).filter(first__gte=since).values_list("first", flat=True):
                d = timezone.localdate(first)
                activations[d] = activations.get(d, 0) + 1
            ops = by_day(Transaction.objects.filter(user__is_staff=False), "created_at")
            kycs = by_day(Kyc.objects.all(), "submitted_at")
            refs = by_day(Referral.objects.all(), "created_at")
            tickets = by_day(Ticket.objects.all(), "created_at")
            rems = by_day(ReminderLog.objects.all(), "sent_at")
            active = {}
            for d, uid in SecurityEvent.objects.filter(kind=SecurityEvent.Kind.LOGIN_OK, at__gte=since, user__is_staff=False).annotate(d=TruncDate("at")).values_list("d", "user_id"):
                active.setdefault(d, set()).add(uid)
            for d, uid in Transaction.objects.filter(created_at__gte=since, user__is_staff=False).annotate(d=TruncDate("created_at")).values_list("d", "user_id"):
                active.setdefault(d, set()).add(uid)
            back = {}
            for u in users.filter(date_joined__gte=since, is_email_verified=True).only("date_joined", "last_login"):
                d = timezone.localdate(u.date_joined)
                if u.last_login and u.last_login >= u.date_joined + timedelta(days=7):
                    back[d] = back.get(d, 0) + 1
            w.writerow(self.COLUMNS)
            for i in range(days):
                d = start + timedelta(days=i)
                v = visits.get(d) or {}
                old_enough = d <= timezone.localdate() - timedelta(days=7)
                w.writerow([d.isoformat(), v.get("v") or 0, v.get("pv") or 0, signups.get(d, 0), verified.get(d, 0), activations.get(d, 0),
                            len(active.get(d, ())), ops.get(d, 0), kycs.get(d, 0), refs.get(d, 0), tickets.get(d, 0), rems.get(d, 0),
                            back.get(d, 0) if old_enough else ""])
            name = "pocketmanager-jours"
        r = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        r["Content-Disposition"] = f'attachment; filename="{name}-{timezone.localdate():%Y-%m-%d}.csv"'
        r["Cache-Control"] = "no-store"
        return r
