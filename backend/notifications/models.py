"""Abonnements Web Push (un par navigateur ou téléphone) et journal des relances envoyées."""

from django.conf import settings
from django.db import models


class PushSubscription(models.Model):
    """Adresse fournie par le navigateur (FCM, Mozilla, Apple…). Les clés servent à chiffrer chaque message
    pour ce seul appareil : le service du navigateur ne lit pas le contenu."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="push_subscriptions")
    endpoint = models.URLField(max_length=1000, unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    label = models.CharField(max_length=80, blank=True)  # « Chrome sur Android »
    created_at = models.DateTimeField(auto_now_add=True)
    last_ok_at = models.DateTimeField(null=True, blank=True)
    failures = models.PositiveSmallIntegerField(default=0)

    class Meta:
        db_table = "push_subscriptions"


class ReminderLog(models.Model):
    """Une relance envoyée. Sert au plafond (pas plus d'une relance tous les deux jours) et aux statistiques."""

    class Kind(models.TextChoices):
        INACTIVE = "inactive", "Pas de visite"
        NO_ENTRY = "no_entry", "Rien noté"
        SAVINGS = "savings", "Épargne en pause"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reminders")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    channel = models.CharField(max_length=5)  # push, email
    days = models.PositiveSmallIntegerField(default=0)  # jours d'inactivité au moment de l'envoi
    sent_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "reminder_logs"
        indexes = [models.Index(fields=["user", "sent_at"]), models.Index(fields=["sent_at"])]
