"""
Schéma financier de PocketManager.

Règles inscrites dans la base elle-même (et pas seulement dans le code) :
- les montants sont en NUMERIC(15,2), strictement positifs ;
- chaque objet appartient à un utilisateur (user_id) ;
- un transfert relie deux portefeuilles différents ;
- aucun solde n'est stocké : il se recalcule (solde initial + revenus - dépenses ± transferts).
Les vérifications d'appartenance croisée (le portefeuille d'une transaction appartient bien
à son auteur, etc.) sont faites dans les services, dans des transactions atomiques.
"""

import uuid
from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models import Q

AMOUNT = {"max_digits": 15, "decimal_places": 2}
POSITIVE = Q(amount__gt=Decimal("0"))


class Owned(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class Wallet(Owned):
    class Type(models.TextChoices):
        CASH = "cash", "Espèces"
        ORANGE = "orange", "Orange Money"
        MTN = "mtn", "MTN MoMo"
        BANK = "bank", "Compte bancaire"
        SAVINGS = "savings", "Épargne"

    name = models.CharField(max_length=60)
    type = models.CharField(max_length=10, choices=Type.choices)
    currency = models.CharField(max_length=3, default="XAF")
    initial_balance = models.DecimalField(**AMOUNT, default=Decimal("0"))
    archived = models.BooleanField(default=False)

    class Meta:
        db_table = "wallets"
        constraints = [
            models.CheckConstraint(condition=Q(initial_balance__gte=0), name="wallet_initial_non_negative"),
            models.UniqueConstraint(fields=["user", "name"], condition=Q(archived=False), name="wallet_active_name_unique"),
        ]


class Category(models.Model):
    """Catégorie système (user nul, gérée par l'administrateur) ou personnelle."""

    class Kind(models.TextChoices):
        INCOME = "income", "Revenu"
        EXPENSE = "expense", "Dépense"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    code = models.SlugField(max_length=40, blank=True)  # identifiant stable des catégories système
    name = models.CharField(max_length=60)
    kind = models.CharField(max_length=7, choices=Kind.choices)
    locked = models.BooleanField(default=False)  # réservée (remboursements, prêts)

    class Meta:
        db_table = "categories"
        constraints = [
            models.UniqueConstraint(fields=["user", "kind", "name"], name="category_unique_per_owner"),
            models.UniqueConstraint(fields=["code"], condition=Q(user__isnull=True) & ~Q(code=""), name="category_system_code_unique"),
        ]


class Transaction(Owned):
    class Kind(models.TextChoices):
        INCOME = "income", "Revenu"
        EXPENSE = "expense", "Dépense"

    class Status(models.TextChoices):
        VALID = "valid", "Validée"
        CANCELLED = "cancelled", "Annulée"

    kind = models.CharField(max_length=7, choices=Kind.choices)
    amount = models.DecimalField(**AMOUNT)
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="+")
    wallet = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="transactions")
    occurred_at = models.DateTimeField()
    description = models.CharField(max_length=120, blank=True)
    note = models.CharField(max_length=240, blank=True)
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.VALID)
    # Clé d'idempotence fournie par le client : une saisie hors ligne renvoyée deux fois ne crée qu'une opération.
    client_ref = models.UUIDField(null=True, blank=True)

    class Meta:
        db_table = "transactions"
        constraints = [
            models.CheckConstraint(condition=POSITIVE, name="transaction_amount_positive"),
            models.UniqueConstraint(fields=["user", "client_ref"], name="transaction_idempotent"),
        ]
        indexes = [models.Index(fields=["user", "occurred_at"]), models.Index(fields=["user", "status", "kind"])]


class Transfer(Owned):
    from_wallet = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="transfers_out")
    to_wallet = models.ForeignKey(Wallet, on_delete=models.PROTECT, related_name="transfers_in")
    amount = models.DecimalField(**AMOUNT)
    occurred_at = models.DateTimeField()
    note = models.CharField(max_length=240, blank=True)
    status = models.CharField(max_length=9, choices=Transaction.Status.choices, default=Transaction.Status.VALID)

    class Meta:
        db_table = "transfers"
        constraints = [
            models.CheckConstraint(condition=POSITIVE, name="transfer_amount_positive"),
            models.CheckConstraint(condition=~Q(from_wallet=models.F("to_wallet")), name="transfer_distinct_wallets"),
        ]


class Budget(Owned):
    month = models.DateField()  # premier jour du mois
    total = models.DecimalField(**AMOUNT)

    class Meta:
        db_table = "budgets"
        constraints = [
            models.UniqueConstraint(fields=["user", "month"], name="budget_one_per_month"),
            models.CheckConstraint(condition=Q(total__gte=0), name="budget_total_non_negative"),
        ]


class BudgetLimit(models.Model):
    budget = models.ForeignKey(Budget, on_delete=models.CASCADE, related_name="limits")
    category = models.ForeignKey(Category, on_delete=models.CASCADE, related_name="+")
    amount = models.DecimalField(**AMOUNT)

    class Meta:
        db_table = "budget_category_limits"
        constraints = [
            models.UniqueConstraint(fields=["budget", "category"], name="budget_limit_unique"),
            models.CheckConstraint(condition=POSITIVE, name="budget_limit_positive"),
        ]


class SavingsGoal(Owned):
    title = models.CharField(max_length=60)
    target = models.DecimalField(**AMOUNT)
    deadline = models.DateField(null=True, blank=True)
    tint = models.CharField(max_length=3, default="thu")
    archived = models.BooleanField(default=False)

    class Meta:
        db_table = "savings_goals"
        constraints = [models.CheckConstraint(condition=Q(target__gt=0), name="goal_target_positive")]


class SavingsContribution(models.Model):
    """Affectation (positive) ou retrait (négatif) d'argent déjà présent dans les portefeuilles : jamais un revenu."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    goal = models.ForeignKey(SavingsGoal, on_delete=models.CASCADE, related_name="contributions")
    amount = models.DecimalField(**AMOUNT)
    occurred_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "savings_contributions"
        constraints = [models.CheckConstraint(condition=~Q(amount=0), name="contribution_non_zero")]


class Debt(Owned):
    class Kind(models.TextChoices):
        DEBT = "debt", "Dette"
        RECEIVABLE = "receivable", "Créance"

    kind = models.CharField(max_length=10, choices=Kind.choices)
    counterparty = models.CharField(max_length=60)
    amount = models.DecimalField(**AMOUNT)
    due_date = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=240, blank=True)

    class Meta:
        db_table = "debts"
        constraints = [models.CheckConstraint(condition=POSITIVE, name="debt_amount_positive")]


class DebtPayment(models.Model):
    """Chaque remboursement crée sa transaction dans le même geste (une seule transaction SQL)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    debt = models.ForeignKey(Debt, on_delete=models.CASCADE, related_name="payments")
    transaction = models.OneToOneField(Transaction, on_delete=models.CASCADE, related_name="debt_payment")
    amount = models.DecimalField(**AMOUNT)
    occurred_at = models.DateTimeField()

    class Meta:
        db_table = "debt_payments"
        constraints = [models.CheckConstraint(condition=POSITIVE, name="debt_payment_positive")]


class NotificationRead(models.Model):
    """Les notifications se calculent ; on ne stocke que celles déjà lues."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    notice_key = models.CharField(max_length=120)
    read_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "notifications_read"
        constraints = [models.UniqueConstraint(fields=["user", "notice_key"], name="notification_read_unique")]


class AIConversation(Owned):
    title = models.CharField(max_length=120, blank=True)

    class Meta:
        db_table = "ai_conversations"


class AIMessage(models.Model):
    class Role(models.TextChoices):
        USER = "user"
        ASSISTANT = "assistant"

    id = models.BigAutoField(primary_key=True)
    conversation = models.ForeignKey(AIConversation, on_delete=models.CASCADE, related_name="messages")
    role = models.CharField(max_length=9, choices=Role.choices)
    content = models.TextField(max_length=4000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "ai_messages"
        ordering = ["created_at"]


class RecurringRule(Owned):
    """Opération qui revient seule (loyer, salaire, abonnement…). Chaque échéance crée une vraie opération,
    une seule fois grâce à une clé d'idempotence dérivée de la règle et de la date."""

    class Frequency(models.TextChoices):
        WEEKLY = "weekly", "Chaque semaine"
        MONTHLY = "monthly", "Chaque mois"

    kind = models.CharField(max_length=7, choices=Transaction.Kind.choices)
    amount = models.DecimalField(**AMOUNT)
    category = models.ForeignKey(Category, on_delete=models.CASCADE, related_name="+")
    wallet = models.ForeignKey(Wallet, on_delete=models.CASCADE, related_name="+")
    description = models.CharField(max_length=120, blank=True)
    frequency = models.CharField(max_length=7, choices=Frequency.choices)
    day = models.PositiveSmallIntegerField(default=1)  # jour du mois (1-31) gardé même si un mois est plus court
    next_date = models.DateField()
    active = models.BooleanField(default=True)
    last_error = models.CharField(max_length=200, blank=True)

    class Meta:
        db_table = "recurring_rules"
        constraints = [models.CheckConstraint(condition=POSITIVE, name="recurring_amount_positive")]
        indexes = [models.Index(fields=["active", "next_date"])]
