"""
Relances automatiques, lancées une fois par jour (Vercel Cron ou n8n appellent /api/v1/cron/reminders/).

Une seule relance par personne et par passage, choisie dans cet ordre :
1. Pas de visite depuis 2, 4, 7, 14 puis 30 jours : cinq relances au plus, puis on se tait jusqu'à son retour.
2. Visite récente, mais rien noté depuis 2 jours ou plus.
3. Un objectif d'épargne sans versement depuis 7 jours ou plus.

Garde-fous :
- jamais plus d'une relance tous les deux jours (même si la tâche tourne deux fois) ;
- seulement les comptes actifs, vérifiés, qui ont laissé « Rappels » activé dans Paramètres ;
- rien pendant la maintenance ;
- notification push si l'appareil est abonné ; sinon e-mail, seulement pour l'absence de visite.
"""

from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.db.models import Count, Exists, F, OuterRef, Q, Subquery
from django.utils import timezone

from accounts.models import PlatformConfig, User
from finance.models import SavingsContribution, SavingsGoal, Transaction

from . import webpush
from .models import PushSubscription, ReminderLog

INACTIVE_STEPS = [2, 4, 7, 14, 30]  # jours sans visite déclenchant chaque relance
NO_ENTRY_DAYS = 2
SAVINGS_DAYS = 7
MIN_GAP = timedelta(hours=44)  # ~2 jours, avec une marge si l'heure du passage varie
MAX_PER_RUN = 300
APP = "/app.html"


@dataclass
class Plan:
    user: User
    kind: str
    days: int
    title: str
    body: str
    url: str


def _first(name: str) -> str:
    return (name or "").strip().split(" ")[0][:30]


def inactive_message(user, stage: int, days: int) -> tuple[str, str]:
    n = _first(user.name)
    if getattr(user, "language", "fr") == "en":
        return [
            (f"{n}, your accounts are waiting", "Two days away: record your latest expenses in 30 seconds."),
            ("Where did your money go this week?", f"{n}, open PocketManager to see where you stand before the month ends."),
            ("A week without tracking", "One minute is enough to bring your accounts up to date. Your budgets are waiting."),
            ("Your budget is moving on without you", f"{n}, it has been two weeks. Take back control: every franc counts."),
            ("We are keeping your place", "Your data is still here, safe. Come back whenever you like."),
        ][stage]
    return [
        (f"{n}, vos comptes vous attendent", "Deux jours sans passer : notez vos dernières dépenses en 30 secondes."),
        ("Où est passé votre argent cette semaine ?", f"{n}, ouvrez PocketManager pour voir où vous en êtes avant la fin du mois."),
        ("Une semaine sans suivi", "Une minute suffit pour remettre vos comptes à jour. Vos budgets vous attendent."),
        ("Votre budget avance sans vous", f"{n}, cela fait deux semaines. Reprenez la main : chaque franc compte."),
        ("On vous garde votre place", "Vos données sont toujours là, en sécurité. Revenez quand vous voulez."),
    ][stage]


def candidates(now=None):
    now = now or timezone.now()
    last_tx = Transaction.objects.filter(user=OuterRef("pk")).order_by("-created_at").values("created_at")[:1]
    last_save = SavingsContribution.objects.filter(goal__user=OuterRef("pk")).order_by("-occurred_at").values("occurred_at")[:1]
    last_rem = ReminderLog.objects.filter(user=OuterRef("pk")).order_by("-sent_at").values("sent_at")[:1]
    goal = SavingsGoal.objects.filter(user=OuterRef("pk"), archived=False).order_by("created_at")
    return (
        User.objects.filter(is_active=True, is_email_verified=True, remind_entry=True)
        .annotate(
            last_tx=Subquery(last_tx), last_save=Subquery(last_save), last_rem=Subquery(last_rem),
            goal_title=Subquery(goal.values("title")[:1]), goal_created=Subquery(goal.values("created_at")[:1]),
            has_push=Exists(PushSubscription.objects.filter(user=OuterRef("pk"))),
        )
        .filter(Q(last_rem__isnull=True) | Q(last_rem__lt=now - MIN_GAP))
        .order_by("last_login")
    )


def plan_for(u, now) -> Plan | None:
    seen = u.last_login or u.date_joined
    days_away = (now - seen).days
    if days_away >= INACTIVE_STEPS[0]:
        stage = ReminderLog.objects.filter(user=u, kind=ReminderLog.Kind.INACTIVE, sent_at__gt=seen).count()
        if stage < len(INACTIVE_STEPS) and days_away >= INACTIVE_STEPS[stage]:
            title, body = inactive_message(u, stage, days_away)
            return Plan(u, ReminderLog.Kind.INACTIVE, days_away, title, body, f"{APP}#/")
        return None  # absent, mais déjà relancé à ce palier (ou cinq fois) : on attend
    days_no_entry = (now - (u.last_tx or u.date_joined)).days
    if days_no_entry >= NO_ENTRY_DAYS:
        en = getattr(u, "language", "fr") == "en"
        return Plan(u, ReminderLog.Kind.NO_ENTRY, days_no_entry,
                    f"Nothing recorded for {days_no_entry} days" if en else f"Rien noté depuis {days_no_entry} jours",
                    "A forgotten expense? Record it while you think of it." if en else "Une dépense oubliée ? Notez-la pendant que vous y pensez.",
                    f"{APP}#/transactions?ajouter=1")
    if u.goal_title:
        days_no_save = (now - (u.last_save or u.goal_created)).days
        if days_no_save >= SAVINGS_DAYS:
            en = getattr(u, "language", "fr") == "en"
            return Plan(u, ReminderLog.Kind.SAVINGS, days_no_save,
                        f"Your goal “{u.goal_title[:40]}” is waiting" if en else f"Votre objectif « {u.goal_title[:40]} » vous attend",
                        "Even 500 FCFA this week brings it closer. Set a little aside today." if en else "Même 500 FCFA cette semaine le rapprochent. Mettez un peu de côté aujourd’hui.",
                        f"{APP}#/epargne")
    return None


def run(dry: bool = False, now=None) -> dict:
    now = now or timezone.now()
    stats = {"checked": 0, "planned": 0, "push": 0, "email": 0, "failed": 0, "skipped": None, "dry": dry, "byKind": {}}
    if PlatformConfig.get().maintenance:
        stats["skipped"] = "maintenance"
        return stats
    plans = []
    for u in candidates(now).iterator(chunk_size=200):
        stats["checked"] += 1
        p = plan_for(u, now)
        if p:
            plans.append(p)
            if len(plans) >= MAX_PER_RUN:
                break
    stats["planned"] = len(plans)
    for p in plans:
        stats["byKind"][p.kind] = stats["byKind"].get(p.kind, 0) + 1
    if dry or not plans:
        return stats

    # 1. Push : tous les appareils de toutes les personnes concernées, envoyés en parallèle.
    by_user = {p.user.pk: p for p in plans}
    subs = list(PushSubscription.objects.filter(user_id__in=[p.user.pk for p in plans if p.user.has_push]))
    results = webpush.send_many([(s, by_user[s.user_id].title, by_user[s.user_id].body, by_user[s.user_id].url, by_user[s.user_id].kind) for s in subs])
    pushed = {s.user_id for s, ok in zip(subs, results) if ok}

    # 2. E-mail en secours : seulement pour l'absence de visite, et seulement sans push réussi.
    from accounts import emails

    logs = []
    for p in plans:
        if p.user.pk in pushed:
            logs.append(ReminderLog(user=p.user, kind=p.kind, channel="push", days=p.days))
            stats["push"] += 1
        elif p.kind == ReminderLog.Kind.INACTIVE:
            emails.send_reminder(p.user, p.title, p.body, f"{settings.FRONTEND_URL}{p.url}")
            logs.append(ReminderLog(user=p.user, kind=p.kind, channel="email", days=p.days))
            stats["email"] += 1
        else:
            stats["failed"] += 1
    ReminderLog.objects.bulk_create(logs)
    return stats


def summary(days: int = 7) -> dict:
    since = timezone.now() - timedelta(days=days)
    rows = ReminderLog.objects.filter(sent_at__gte=since).values("kind", "channel").annotate(n=Count("id"))
    out = {"days": days, "devices": PushSubscription.objects.count(), "usersWithPush": PushSubscription.objects.values("user").distinct().count(), "sent": {}}
    for r in rows:
        out["sent"].setdefault(r["kind"], {})[r["channel"]] = r["n"]
    out["returned"] = (
        ReminderLog.objects.filter(sent_at__gte=since, user__last_login__gt=F("sent_at")).values("user").distinct().count()
    )  # personnes revenues après une relance
    return out
