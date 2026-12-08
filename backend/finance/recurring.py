"""
Opérations récurrentes.

Les échéances arrivées sont transformées en opérations réelles à l'ouverture de l'application (GET /state/)
et chaque jour par la tâche planifiée. Chaque échéance a une clé d'idempotence (uuid5 de la règle et de la date) :
même appelée deux fois, elle ne crée qu'une opération. Une échéance impossible (solde insuffisant, portefeuille
archivé) est notée sur la règle, l'utilisateur est prévenu, et la règle passe à l'échéance suivante.
"""

import calendar
import uuid
from datetime import date, datetime, time, timedelta

from django.db import transaction
from django.utils import timezone

from . import services as S
from .models import Category, RecurringRule, Wallet

MAX_CATCH_UP = 12  # au plus un an d'échéances rattrapées d'un coup


def add_month(d: date, day: int) -> date:
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return date(y, m, min(day, calendar.monthrange(y, m)[1]))


def following(rule: RecurringRule, d: date) -> date:
    return d + timedelta(days=7) if rule.frequency == RecurringRule.Frequency.WEEKLY else add_month(d, rule.day)


def create_rule(user, d: dict) -> RecurringRule:
    kind = d.get("kind")
    if kind not in ("income", "expense"):
        raise S.RuleError("Type d’opération inconnu.")
    freq = d.get("frequency")
    if freq not in RecurringRule.Frequency.values:
        raise S.RuleError("Choisissez une fréquence : chaque semaine ou chaque mois.")
    cat = S.category_for(user, d.get("categoryId"), kind)
    if cat.locked:
        raise S.RuleError("Cette catégorie est réservée aux dettes et créances.")
    wallet = S.own(Wallet, user, d.get("walletId"))
    start = S.day_or_none(d.get("startDate"), "La date de la prochaine échéance")
    today = timezone.localdate()
    if start is None or start <= today or start > today + timedelta(days=400):
        raise S.RuleError("La prochaine échéance doit être dans le futur (dans l’année).")
    if RecurringRule.objects.filter(user=user, active=True).count() >= 30:
        raise S.RuleError("30 opérations automatiques au plus.")
    return RecurringRule.objects.create(
        user=user, kind=kind, amount=S.amount(d.get("amount")), category=cat, wallet=wallet,
        description=S.text(d.get("description"), 120, "La description") or cat.name,
        frequency=freq, day=start.day, next_date=start,
    )


def run_due(user=None, today=None) -> dict:
    """Crée les opérations dues. Renvoie {"created": n, "failed": n}."""
    today = today or timezone.localdate()
    qs = RecurringRule.objects.filter(active=True, next_date__lte=today)
    if user is not None:
        qs = qs.filter(user=user)
    out = {"created": 0, "failed": 0}
    for rule_id in list(qs.values_list("id", flat=True)[:500]):
        with transaction.atomic():
            rule = RecurringRule.objects.select_for_update().select_related("user", "category").filter(pk=rule_id, active=True).first()
            if rule is None:
                continue
            for _ in range(MAX_CATCH_UP):
                if rule.next_date > today:
                    break
                when = timezone.make_aware(datetime.combine(rule.next_date, time(8, 0)))
                ref = str(uuid.uuid5(rule.id, rule.next_date.isoformat()))
                try:
                    with transaction.atomic():
                        S.add_transaction(rule.user, {
                            "kind": rule.kind, "amount": str(rule.amount), "categoryId": str(rule.category_id), "walletId": str(rule.wallet_id),
                            "date": when.isoformat(), "description": rule.description, "note": "Opération automatique", "clientRef": ref,
                        })
                    rule.last_error = ""
                    out["created"] += 1
                except S.RuleError as e:
                    rule.last_error = f"{rule.next_date:%d/%m} : {e}"[:200]
                    out["failed"] += 1
                    _warn(rule, str(e))
                rule.next_date = following(rule, rule.next_date)
            rule.save(update_fields=["next_date", "last_error"])
    return out


def _warn(rule: RecurringRule, reason: str):
    try:
        from notifications.webpush import notify, say

        notify(rule.user, say(rule.user, f"« {rule.description} » non enregistrée", f"“{rule.description}” not recorded"), reason, "/app.html#/transactions", "recurring")
    except Exception:
        pass


def rule_dict(r: RecurringRule) -> dict:
    return {
        "id": str(r.id), "kind": r.kind, "amount": int(r.amount), "categoryId": str(r.category_id), "walletId": str(r.wallet_id),
        "description": r.description, "frequency": r.frequency, "nextDate": r.next_date.isoformat(), "active": r.active, "lastError": r.last_error,
    }
