"""Messages au support : une conversation par sujet, entre un utilisateur et l'équipe."""

import uuid

from django.conf import settings
from django.db import models


class Ticket(models.Model):
    class Status(models.TextChoices):
        OPEN = "open", "En attente de l’équipe"
        ANSWERED = "answered", "Répondu"
        CLOSED = "closed", "Clos"

    class Topic(models.TextChoices):
        ACCOUNT = "account", "Mon compte"
        MONEY = "money", "Portefeuilles et opérations"
        KYC = "kyc", "Vérification d’identité"
        REFERRAL = "referral", "Parrainage"
        BUG = "bug", "Un problème dans l’application"
        IDEA = "idea", "Une idée"
        OTHER = "other", "Autre"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tickets")
    topic = models.CharField(max_length=10, choices=Topic.choices, default=Topic.OTHER)
    subject = models.CharField(max_length=120)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.OPEN)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "support_tickets"
        indexes = [models.Index(fields=["status", "updated_at"]), models.Index(fields=["user", "updated_at"])]


class Message(models.Model):
    ticket = models.ForeignKey(Ticket, on_delete=models.CASCADE, related_name="messages")
    from_staff = models.BooleanField(default=False)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    body = models.TextField(max_length=3000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "support_messages"
        ordering = ["created_at"]
