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
from datetime import timedelta

from .models import PlatformConfig, Referral, User, new_referral_code

CODE = re.compile(r"^[A-Z0-9]{4,12}$")
DAILY_CAP = 10  # bonus gagnés par parrain et par jour avant vérification par l'équipe
SAME_NETWORK_DAYS = 30
# Adresses jetables : l'inscription reste possible, mais elle ne rapporte pas de bonus au parrain.
DISPOSABLE = {
    "yopmail.com", "yopmail.fr", "mailinator.com", "guerrillamail.com", "guerrillamail.info", "sharklasers.com", "10minutemail.com",
    "10minutemail.net", "tempmail.com", "temp-mail.org", "tempmail.net", "throwawaymail.com", "trashmail.com", "getnada.com",
    "dispostable.com", "maildrop.cc", "mailnesia.com", "mohmal.com", "emailondeck.com", "fakeinbox.com", "mintemail.com",
    "spamgourmet.com", "tempr.email", "moakt.com", "mailcatch.com", "jetable.org", "mytemp.email", "tmpmail.org", "burnermail.io",
    "minuteinbox.com", "inboxkitten.com", "1secmail.com", "byom.de", "discard.email", "cuvox.de", "armyspy.com", "dayrep.com",
}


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


def attach(referee, raw_code: str, ip: str | None = None) -> None:
    """Rattache un nouvel inscrit à son parrain. Un code inconnu, ou une adresse jetable, est ignoré sans erreur."""
    code = (raw_code or "").strip().upper()
    if not CODE.match(code):
        return
    if referee.email.rpartition("@")[2] in DISPOSABLE:
        return
    referrer = User.objects.filter(referral_code=code, is_active=True).exclude(pk=referee.pk).first()
    if referrer is None:
        return
    reason = ""
    if ip:
        from .models import SecurityEvent

        recent = timezone.now() - timedelta(days=SAME_NETWORK_DAYS)
        if SecurityEvent.objects.filter(user=referrer, ip=ip, at__gte=recent, kind__in=[SecurityEvent.Kind.LOGIN_OK, SecurityEvent.Kind.REGISTER]).exists():
            reason = "Inscrit depuis le même réseau internet que le parrain"
    Referral.objects.get_or_create(referee=referee, defaults={"referrer": referrer, "reason": reason})


def mark_earned(referee) -> None:
    bonus = PlatformConfig.get().referral_bonus
    ref = Referral.objects.filter(referee=referee, status=Referral.Status.PENDING, referrer__is_active=True).select_related("referrer").first()
    if ref is None:
        return
    today_start = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
    if not ref.reason and Referral.objects.filter(referrer=ref.referrer, status=Referral.Status.EARNED, earned_at__gte=today_start).count() >= DAILY_CAP:
        ref.reason = f"Plus de {DAILY_CAP} filleuls confirmés dans la journée"
    if ref.reason:  # doute : le bonus attend la décision de l'équipe
        Referral.objects.filter(pk=ref.pk, status=Referral.Status.PENDING).update(status=Referral.Status.FLAGGED, bonus=bonus, reason=ref.reason[:120])
        return
    updated = Referral.objects.filter(pk=ref.pk, status=Referral.Status.PENDING).update(status=Referral.Status.EARNED, bonus=bonus, earned_at=timezone.now())
    if updated:
        from notifications.webpush import notify, say

        first = referee.name.split(" ")[0][:30]
        notify(ref.referrer, f"+{bonus} FCFA " + say(ref.referrer, "de bonus", "bonus"),
               say(ref.referrer, f"{first} a rejoint PocketManager grâce à vous.", f"{first} joined PocketManager thanks to you."), "/app.html#/parrainage", "referral")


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
        "pending": Referral.objects.filter(referrer=user, status__in=[Referral.Status.PENDING, Referral.Status.FLAGGED]).count(),
        "total": agg["total"] or 0,
        "recent": [
            {"name": r.referee.name.split(" ")[0][:30], "status": r.status, "bonus": r.bonus, "date": (r.earned_at or r.created_at).isoformat()}
            for r in Referral.objects.filter(referrer=user).select_related("referee").order_by("-created_at")[:20]
        ],
    }
