"""
Parrainage.

- Chaque utilisateur a un code (créé à la première demande) et un lien : /inscription.html?parrain=CODE.
- Un nouvel inscrit qui arrive avec un code valide devient filleul (en attente).
- Quand le filleul confirme son e-mail, le parrain gagne le bonus fixé par l'admin (350 FCFA par défaut).
  Le montant est figé à ce moment-là : changer le réglage ne modifie pas les bonus déjà gagnés.
- Le bonus s'accumule ; il sera retirable quand les paiements Mobile Money seront ouverts.
"""

import re

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone

from .models import PlatformConfig, Referral, User, new_referral_code

CODE = re.compile(r"^[A-Z0-9]{4,12}$")


def code_for(user) -> str:
    if user.referral_code:
        return user.referral_code
    for _ in range(5):
        code = new_referral_code()
        try:
            with transaction.atomic():
                updated = User.objects.filter(pk=user.pk, referral_code__isnull=True).update(referral_code=code)
        except IntegrityError:
            continue  # code déjà pris : on en tire un autre
        if not updated:  # créé entre-temps par une autre requête
            user.refresh_from_db(fields=["referral_code"])
            return user.referral_code
        user.referral_code = code
        return code
    raise RuntimeError("Impossible de créer un code de parrainage.")


def attach(referee, raw_code: str) -> None:
    """Rattache un nouvel inscrit à son parrain. Un code inconnu est ignoré sans erreur."""
    code = (raw_code or "").strip().upper()
    if not CODE.match(code):
        return
    referrer = User.objects.filter(referral_code=code, is_active=True).exclude(pk=referee.pk).first()
    if referrer is None:
        return
    Referral.objects.get_or_create(referee=referee, defaults={"referrer": referrer})


def mark_earned(referee) -> None:
    bonus = PlatformConfig.get().referral_bonus
    ref = Referral.objects.filter(referee=referee, status=Referral.Status.PENDING, referrer__is_active=True).select_related("referrer").first()
    if ref is None:
        return
    updated = Referral.objects.filter(pk=ref.pk, status=Referral.Status.PENDING).update(status=Referral.Status.EARNED, bonus=bonus, earned_at=timezone.now())
    if updated:
        from notifications.webpush import notify

        notify(ref.referrer, f"+{bonus} FCFA de bonus", f"{referee.name.split(' ')[0][:30]} a rejoint PocketManager grâce à vous.", "/app.html#/parrainage", "referral")


def summary(user) -> dict:
    agg = Referral.objects.filter(referrer=user).aggregate(
        invited=Count("id"),
        earned=Count("id", filter=Q(status=Referral.Status.EARNED)),
        total=Sum("bonus", filter=Q(status=Referral.Status.EARNED)),
    )
    code = code_for(user)
    return {
        "code": code,
        "link": f"{settings.FRONTEND_URL}/inscription.html?parrain={code}",
        "bonus": PlatformConfig.get().referral_bonus,
        "invited": agg["invited"] or 0,
        "confirmed": agg["earned"] or 0,
        "pending": (agg["invited"] or 0) - (agg["earned"] or 0),
        "total": agg["total"] or 0,
        "recent": [
            {"name": r.referee.name.split(" ")[0][:30], "status": r.status, "bonus": r.bonus, "date": (r.earned_at or r.created_at).isoformat()}
            for r in Referral.objects.filter(referrer=user).select_related("referee").order_by("-created_at")[:20]
        ],
    }
