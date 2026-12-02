"""
Règles métier, côté serveur. Elles reprennent celles de frontend/src/app/engine.ts,
mais ici elles font foi : le client peut être contourné, pas le serveur.

Chaque commande :
- ne touche qu'aux objets de l'utilisateur connecté (sinon : introuvable, comme s'il n'existait pas) ;
- verrouille les portefeuilles concernés (select_for_update) pour éviter deux débits simultanés ;
- s'exécute dans une transaction SQL : tout ou rien.
"""

import re
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime

from .models import Budget, BudgetLimit, Category, Debt, DebtPayment, SavingsContribution, SavingsGoal, Transaction, Transfer, Wallet

ZERO = Decimal("0")
VALID = Transaction.Status.VALID


class RuleError(Exception):
    """Règle métier non respectée : message lisible renvoyé tel quel (400)."""


class NotFound(Exception):
    """Objet absent ou appartenant à un autre utilisateur : on ne distingue pas (404)."""


def fmt(n: Decimal) -> str:
    return f"{int(n):,}".replace(",", " ")


def amount(value, what="Le montant") -> Decimal:
    try:
        d = Decimal(str(value))
    except Exception:
        raise RuleError(f"{what} n’est pas un nombre.")
    if not d.is_finite() or d <= 0 or d != d.to_integral_value() or d >= Decimal("1e13"):
        raise RuleError(f"{what} doit être un nombre entier positif.")
    return d


CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")
OLDEST = datetime(2000, 1, 1, tzinfo=dt_timezone.utc)


def text(value, limit: int, what="Ce texte") -> str:
    """Texte saisi : chaîne obligatoire (ou vide), sans caractères de contrôle ni d'inversion d'écriture, coupé à la limite."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise RuleError(f"{what} doit être du texte.")
    return CONTROL.sub("", value).strip()[:limit]


def when(value):
    """Date et heure d'une opération : ISO 8601, entre 2000 et un an dans le futur. Vide : maintenant."""
    if value in (None, ""):
        return timezone.now()
    if not isinstance(value, str):
        raise RuleError("La date n’est pas valide.")
    try:  # « 2026-02-30 » est bien formé mais impossible : ValueError
        d = parse_datetime(value)
        if d is None:
            day = parse_date(value)
            d = datetime(day.year, day.month, day.day, 12) if day else None
    except ValueError:
        d = None
    if d is None:
        raise RuleError("La date n’est pas valide.")
    if timezone.is_naive(d):
        d = timezone.make_aware(d)
    if not OLDEST <= d <= timezone.now() + timedelta(days=366):
        raise RuleError("La date doit se situer entre 2000 et l’an prochain.")
    return d


def day_or_none(value, what="La date"):
    """Date simple (échéance, date limite) : AAAA-MM-JJ, ou rien."""
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise RuleError(f"{what} n’est pas valide.")
    try:
        d = date.fromisoformat(value)
    except ValueError:
        raise RuleError(f"{what} n’est pas valide.")
    if not date(2000, 1, 1) <= d <= date(2100, 12, 31):
        raise RuleError(f"{what} doit se situer entre 2000 et 2100.")
    return d


def own(model, user, pk, *, lock=False, **extra):
    """L'objet de cet utilisateur, ou NotFound : un identifiant d'un autre compte est traité comme inexistant."""
    qs = model.objects.select_for_update() if lock else model.objects
    try:
        return qs.get(pk=pk, user=user, **extra)
    except (model.DoesNotExist, ValueError, TypeError, ValidationError):
        raise NotFound()


# ---------------------------------------------------------------- Soldes


def balance(wallet: Wallet) -> Decimal:
    tx = Transaction.objects.filter(wallet=wallet, status=VALID)
    inc = tx.filter(kind="income").aggregate(s=Sum("amount"))["s"] or ZERO
    exp = tx.filter(kind="expense").aggregate(s=Sum("amount"))["s"] or ZERO
    tr = Transfer.objects.filter(status=VALID)
    out = tr.filter(from_wallet=wallet).aggregate(s=Sum("amount"))["s"] or ZERO
    inn = tr.filter(to_wallet=wallet).aggregate(s=Sum("amount"))["s"] or ZERO
    return wallet.initial_balance + inc - exp - out + inn


def total_balance(user) -> Decimal:
    return sum((balance(w) for w in Wallet.objects.filter(user=user)), ZERO)


def goal_saved(goal) -> Decimal:
    return goal.contributions.aggregate(s=Sum("amount"))["s"] or ZERO


def allocated(user) -> Decimal:
    return SavingsContribution.objects.filter(goal__user=user, goal__archived=False).aggregate(s=Sum("amount"))["s"] or ZERO


def assert_funds(wallet: Wallet, needed: Decimal, refund: Decimal = ZERO):
    if wallet.archived:
        raise RuleError(f"Le portefeuille « {wallet.name} » est archivé.")
    if wallet.type == Wallet.Type.BANK:  # un compte bancaire peut passer à découvert
        return
    available = balance(wallet) + refund
    if needed > available:
        raise RuleError(f"Solde insuffisant sur « {wallet.name} » : {fmt(available)} disponibles.")


def category_for(user, pk, kind):
    try:
        c = Category.objects.get(Q(user=user) | Q(user__isnull=True), pk=pk)
    except (Category.DoesNotExist, ValueError, TypeError, ValidationError):
        raise RuleError("Choisissez une catégorie.")
    if c.kind != kind:
        raise RuleError(f"« {c.name} » est une catégorie de {'revenu' if c.kind == 'income' else 'dépense'}.")
    return c


def debt_category(code):
    return Category.objects.get(user__isnull=True, code=code)


# ---------------------------------------------------------------- Transactions


@transaction.atomic
def add_transaction(user, d: dict, *, allow_locked=False) -> Transaction:
    kind = d.get("kind")
    if kind not in ("income", "expense"):
        raise RuleError("Type d’opération inconnu.")
    a = amount(d.get("amount"))
    cat = category_for(user, d.get("categoryId"), kind)
    if cat.locked and not allow_locked:
        raise RuleError("Cette catégorie est réservée aux dettes et créances.")
    wallet = own(Wallet, user, d.get("walletId"), lock=True)
    if kind == "expense":
        assert_funds(wallet, a)
    elif wallet.archived:
        raise RuleError(f"Le portefeuille « {wallet.name} » est archivé.")
    ref = d.get("clientRef")
    if ref is not None and not (isinstance(ref, str) and re.fullmatch(r"[0-9a-fA-F-]{36}", ref)):
        ref = None
    if ref and Transaction.objects.filter(user=user, client_ref=ref).exists():
        return Transaction.objects.get(user=user, client_ref=ref)  # renvoi d'une saisie déjà reçue
    return Transaction.objects.create(
        user=user, kind=kind, amount=a, category=cat, wallet=wallet,
        occurred_at=when(d.get("date")),
        description=text(d.get("description"), 120, "La description") or cat.name,
        note=text(d.get("note"), 240, "La note"), client_ref=ref or None,
    )


def _origin_guard(t: Transaction):
    if hasattr(t, "debt_payment"):
        raise RuleError("Cette opération vient d’un remboursement : gérez-la depuis Dettes et créances.")


@transaction.atomic
def update_transaction(user, pk, d: dict) -> Transaction:
    t = own(Transaction, user, pk, lock=True)
    _origin_guard(t)
    kind = d.get("kind", t.kind)
    a = amount(d.get("amount", t.amount))
    cat = category_for(user, d.get("categoryId", t.category_id), kind)
    if cat.locked:
        raise RuleError("Cette catégorie est réservée aux dettes et créances.")
    wallet = own(Wallet, user, d.get("walletId", t.wallet_id), lock=True)
    if kind == "expense" and t.status == VALID:
        # L'ancienne version de l'opération est retirée du calcul avant de juger la nouvelle.
        refund = ZERO
        if t.wallet_id == wallet.id:
            refund = t.amount if t.kind == "expense" else -t.amount
        assert_funds(wallet, a, refund=refund)
    t.kind, t.amount, t.category, t.wallet = kind, a, cat, wallet
    if d.get("date"):
        t.occurred_at = when(d["date"])
    t.description = text(d.get("description", t.description), 120, "La description") or cat.name
    t.note = text(d.get("note", t.note), 240, "La note")
    t.save()
    return t


@transaction.atomic
def set_transaction_status(user, pk, status) -> Transaction:
    if status not in ("valid", "cancelled"):
        raise RuleError("Statut inconnu.")
    t = own(Transaction, user, pk, lock=True)
    _origin_guard(t)
    if status == "valid" and t.status != VALID and t.kind == "expense":
        assert_funds(Wallet.objects.select_for_update().get(pk=t.wallet_id), t.amount)
    t.status = status
    t.save(update_fields=["status"])
    return t


@transaction.atomic
def delete_transaction(user, pk):
    t = own(Transaction, user, pk, lock=True)
    _origin_guard(t)
    t.delete()


# ---------------------------------------------------------------- Portefeuilles et transferts


@transaction.atomic
def add_wallet(user, d: dict) -> Wallet:
    name = text(d.get("name"), 60, "Le nom")
    if not name:
        raise RuleError("Donnez un nom au portefeuille.")
    if d.get("type") not in Wallet.Type.values:
        raise RuleError("Type de portefeuille inconnu.")
    try:
        initial = Decimal(str(d.get("initial") or 0))
    except Exception:
        raise RuleError("Le solde initial doit être un nombre entier, 0 ou plus.")
    if not initial.is_finite() or initial < 0 or initial != initial.to_integral_value() or initial >= Decimal("1e13"):
        raise RuleError("Le solde initial doit être un nombre entier, 0 ou plus.")
    if Wallet.objects.filter(user=user, archived=False, name__iexact=name).exists():
        raise RuleError("Un portefeuille porte déjà ce nom.")
    return Wallet.objects.create(user=user, name=name, type=d["type"], initial_balance=initial, currency=user.currency)


@transaction.atomic
def rename_wallet(user, pk, name) -> Wallet:
    w = own(Wallet, user, pk, lock=True)
    name = text(name, 60, "Le nom")
    if not name:
        raise RuleError("Donnez un nom au portefeuille.")
    if Wallet.objects.filter(user=user, archived=False, name__iexact=name).exclude(pk=w.pk).exists():
        raise RuleError("Un portefeuille porte déjà ce nom.")
    w.name = name
    w.save(update_fields=["name"])
    return w


@transaction.atomic
def archive_wallet(user, pk, archived: bool) -> Wallet:
    w = own(Wallet, user, pk, lock=True)
    if archived and balance(w) != 0:
        raise RuleError("Videz d’abord ce portefeuille par un transfert : son solde doit être à 0 pour l’archiver.")
    w.archived = bool(archived)
    w.save(update_fields=["archived"])
    return w


@transaction.atomic
def add_transfer(user, d: dict) -> Transfer:
    a = amount(d.get("amount"))
    if str(d.get("fromId")) == str(d.get("toId")):
        raise RuleError("Choisissez deux portefeuilles différents.")
    src = own(Wallet, user, d.get("fromId"), lock=True)
    dst = own(Wallet, user, d.get("toId"), lock=True)
    if dst.archived:
        raise RuleError(f"Le portefeuille « {dst.name} » est archivé.")
    assert_funds(src, a)
    return Transfer.objects.create(user=user, from_wallet=src, to_wallet=dst, amount=a, occurred_at=when(d.get("date")), note=text(d.get("note"), 240, "La note"))


@transaction.atomic
def set_transfer_status(user, pk, status) -> Transfer:
    if status not in ("valid", "cancelled"):
        raise RuleError("Statut inconnu.")
    t = own(Transfer, user, pk, lock=True)
    src = Wallet.objects.select_for_update().get(pk=t.from_wallet_id)
    dst = Wallet.objects.select_for_update().get(pk=t.to_wallet_id)
    if status == "valid" and t.status != VALID:
        assert_funds(src, t.amount)
    if status == "cancelled" and t.status == VALID and dst.type != Wallet.Type.BANK and balance(dst) < t.amount:
        raise RuleError(f"« {dst.name} » n’a plus assez pour annuler ce transfert.")
    t.status = status
    t.save(update_fields=["status"])
    return t


# ---------------------------------------------------------------- Budgets


@transaction.atomic
def set_budget(user, month: str, d: dict) -> Budget:
    try:
        first = date.fromisoformat(f"{month}-01")
    except ValueError:
        raise RuleError("Mois invalide.")
    try:
        total = Decimal(str(d.get("total") or 0))
    except Exception:
        raise RuleError("Le budget global doit être un nombre entier.")
    limits_in = d.get("limits") or {}
    if not isinstance(limits_in, dict) or len(limits_in) > 100:
        raise RuleError("Plafonds invalides.")
    if not total.is_finite() or total < 0 or total != total.to_integral_value() or total >= Decimal("1e13"):
        raise RuleError("Le budget global doit être un nombre entier.")
    limits = {}
    for cid, v in limits_in.items():
        try:
            v = Decimal(str(v or 0))
        except Exception:
            raise RuleError("Chaque plafond doit être un nombre entier positif.")
        if not v.is_finite() or v < 0 or v != v.to_integral_value() or v >= Decimal("1e13"):
            raise RuleError("Chaque plafond doit être un nombre entier positif.")
        if v > 0:
            cat = category_for(user, cid, "expense")
            limits[cat] = v
    s = sum(limits.values(), ZERO)
    if total > 0 and s > total:
        raise RuleError(f"Les plafonds ({fmt(s)}) dépassent le budget global ({fmt(total)}).")
    b, _ = Budget.objects.update_or_create(user=user, month=first, defaults={"total": total})
    b.limits.all().delete()
    BudgetLimit.objects.bulk_create([BudgetLimit(budget=b, category=c, amount=v) for c, v in limits.items()])
    return b


# ---------------------------------------------------------------- Épargne


@transaction.atomic
def add_goal(user, d: dict) -> SavingsGoal:
    title = text(d.get("title"), 60, "Le nom")
    if not title:
        raise RuleError("Donnez un nom à l’objectif.")
    tint = d.get("tint") if d.get("tint") in {"mon", "tue", "wed", "thu", "fri", "sat", "sun"} else "thu"
    deadline = day_or_none(d.get("deadline"), "La date limite")
    return SavingsGoal.objects.create(user=user, title=title, target=amount(d.get("target"), "Le montant cible"), deadline=deadline, tint=tint)


@transaction.atomic
def move_goal(user, pk, value) -> SavingsContribution:
    g = own(SavingsGoal, user, pk, lock=True, archived=False)
    try:
        v = Decimal(str(value))
    except Exception:
        raise RuleError("Indiquez un montant entier.")
    if not v.is_finite() or v == 0 or v != v.to_integral_value() or abs(v) >= Decimal("1e13"):
        raise RuleError("Indiquez un montant entier.")
    Wallet.objects.select_for_update().filter(user=user).exists()  # sérialise les affectations du même utilisateur
    if v > 0:
        free = total_balance(user) - allocated(user)
        if v > free:
            raise RuleError(f"Vous n’avez que {fmt(free)} de disponible non affecté.")
    elif -v > goal_saved(g):
        raise RuleError(f"Cet objectif ne contient que {fmt(goal_saved(g))}.")
    return SavingsContribution.objects.create(goal=g, amount=v)


@transaction.atomic
def archive_goal(user, pk):
    g = own(SavingsGoal, user, pk, lock=True)
    g.contributions.all().delete()  # l'argent réservé redevient disponible
    g.archived = True
    g.save(update_fields=["archived"])


# ---------------------------------------------------------------- Dettes et créances


@transaction.atomic
def add_debt(user, d: dict) -> Debt:
    kind = d.get("kind")
    if kind not in ("debt", "receivable"):
        raise RuleError("Type inconnu.")
    person = text(d.get("person"), 60, "Le nom")
    if not person:
        raise RuleError("Indiquez le nom de la personne ou de l’organisme.")
    a = amount(d.get("amount"))
    due = day_or_none(d.get("dueDate"), "La date d’échéance")
    debt = Debt.objects.create(user=user, kind=kind, counterparty=person, amount=a, due_date=due, note=text(d.get("note"), 240, "La note"))
    if d.get("moveWalletId"):
        # L'argent a bougé au moment du prêt ou de l'emprunt : enregistré dans le même geste.
        add_transaction(user, {
            "kind": "income" if kind == "debt" else "expense", "amount": a,
            "categoryId": debt_category("emprunt-recu" if kind == "debt" else "pret-accorde").id,
            "walletId": d["moveWalletId"], "description": f"Emprunt auprès de {person}" if kind == "debt" else f"Prêt à {person}",
        }, allow_locked=True)
    return debt


def debt_remaining(debt) -> Decimal:
    return debt.amount - (debt.payments.aggregate(s=Sum("amount"))["s"] or ZERO)


@transaction.atomic
def pay_debt(user, pk, d: dict) -> DebtPayment:
    debt = own(Debt, user, pk, lock=True)
    a = amount(d.get("amount"))
    rest = debt_remaining(debt)
    if a > rest:
        raise RuleError(f"Il ne reste que {fmt(rest)} à {'rembourser' if debt.kind == 'debt' else 'récupérer'}.")
    tx = add_transaction(user, {
        "kind": "expense" if debt.kind == "debt" else "income", "amount": a,
        "categoryId": debt_category("remb-dette" if debt.kind == "debt" else "remb-recu").id,
        "walletId": d.get("walletId"), "date": d.get("date"),
        "description": f"Remboursement à {debt.counterparty}" if debt.kind == "debt" else f"Remboursement de {debt.counterparty}",
    }, allow_locked=True)
    return DebtPayment.objects.create(debt=debt, transaction=tx, amount=a, occurred_at=tx.occurred_at)


@transaction.atomic
def undo_debt_payment(user, pk):
    try:
        p = DebtPayment.objects.select_for_update().get(pk=pk, debt__user=user)
    except (DebtPayment.DoesNotExist, ValueError, TypeError, ValidationError):
        raise NotFound()
    p.transaction.delete()  # supprime aussi le paiement (cascade)


@transaction.atomic
def delete_debt(user, pk):
    debt = own(Debt, user, pk, lock=True)
    if debt.payments.exists():
        raise RuleError("Des remboursements sont enregistrés : annulez-les d’abord, l’historique doit rester cohérent.")
    debt.delete()


# ---------------------------------------------------------------- Catégories personnelles


@transaction.atomic
def add_category(user, d: dict, *, system=False) -> Category:
    name = text(d.get("name"), 60, "Le nom")
    kind = d.get("kind")
    if not name:
        raise RuleError("Donnez un nom à la catégorie.")
    if kind not in ("income", "expense"):
        raise RuleError("Type inconnu.")
    owner = None if system else user
    if Category.objects.filter(Q(user=owner) | Q(user__isnull=True), kind=kind, name__iexact=name).exists():
        raise RuleError("Cette catégorie existe déjà.")
    return Category.objects.create(user=owner, name=name, kind=kind)


@transaction.atomic
def delete_category(user, pk, *, system=False):
    try:
        c = Category.objects.select_for_update().get(pk=pk, user=None if system else user)
    except (Category.DoesNotExist, ValueError, TypeError, ValidationError):
        raise NotFound()
    if c.locked:
        raise RuleError("Cette catégorie sert aux remboursements : elle ne peut pas être supprimée.")
    if Transaction.objects.filter(category=c).exists():
        raise RuleError("Des opérations utilisent cette catégorie : elle ne peut pas être supprimée.")
    c.delete()
