"""
API financière. Une seule lecture (GET /state/) renvoie tout le compte de l'utilisateur connecté ;
chaque modification passe par une commande qui applique les règles de services.py.
Aucune vue ne lit un identifiant d'utilisateur venu du client : tout part de request.user.
"""

from django.db.models import Q
from rest_framework import status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts import kyc, referrals
from accounts.models import PlatformConfig, UserMfa
from accounts.serializers import UserSerializer

from . import services as S
from . import recurring
from .models import RecurringRule
from .models import Budget, Category, Debt, DebtPayment, NotificationRead, SavingsContribution, SavingsGoal, Transaction, Transfer, Wallet


def n(d) -> int:
    return int(d)


def iso(dt):
    return dt.isoformat() if dt else None


class Command(APIView):
    """Traduit les erreurs métier en réponses propres ; limite le débit des écritures."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "writes"

    def handle_exception(self, exc):
        if isinstance(exc, S.RuleError):
            return Response({"detail": str(exc), "code": "rule"}, status=status.HTTP_400_BAD_REQUEST)
        if isinstance(exc, S.NotFound):
            return Response({"detail": "Introuvable.", "code": "not_found"}, status=status.HTTP_404_NOT_FOUND)
        return super().handle_exception(exc)

    @staticmethod
    def ok(obj_id=None, code=status.HTTP_200_OK):
        return Response({"id": str(obj_id)} if obj_id else {"ok": True}, status=code)


class StateView(APIView):
    def get(self, request):
        u = request.user
        cfg = PlatformConfig.get()
        recurring.run_due(u)  # échéances arrivées depuis la dernière visite
        wallets = list(Wallet.objects.filter(user=u).order_by("created_at"))
        goals = list(SavingsGoal.objects.filter(user=u).order_by("created_at"))
        debts = list(Debt.objects.filter(user=u).order_by("-created_at"))
        return Response({
            "profile": UserSerializer(u, context={"request": request}).data,
            "config": {"thresholds": [cfg.threshold_1, cfg.threshold_2, cfg.threshold_3], "aiDailyQuota": cfg.ai_daily_quota},
            "wallets": [{"id": str(w.id), "name": w.name, "type": w.type, "initial": n(w.initial_balance), "createdAt": iso(w.created_at), "archived": w.archived} for w in wallets],
            "categories": [
                {"id": str(c.id), "name": c.name, "kind": c.kind, "system": c.user_id is None, "locked": c.locked, "code": c.code}
                for c in Category.objects.filter(Q(user=u) | Q(user__isnull=True)).order_by("kind", "name")
            ],
            "transactions": [
                {
                    "id": str(t.id), "kind": t.kind, "amount": n(t.amount), "categoryId": str(t.category_id), "walletId": str(t.wallet_id),
                    "date": iso(t.occurred_at), "description": t.description, "note": t.note, "status": t.status,
                    **({"origin": {"type": "debt", "debtId": str(t.debt_payment.debt_id)}} if hasattr(t, "debt_payment") else {}),
                }
                for t in Transaction.objects.filter(user=u).select_related("debt_payment").order_by("-occurred_at")
            ],
            "transfers": [
                {"id": str(t.id), "fromId": str(t.from_wallet_id), "toId": str(t.to_wallet_id), "amount": n(t.amount), "date": iso(t.occurred_at), "note": t.note, "status": t.status}
                for t in Transfer.objects.filter(user=u).order_by("-occurred_at")
            ],
            "budgets": [
                {"month": b.month.strftime("%Y-%m"), "total": n(b.total), "limits": {str(l.category_id): n(l.amount) for l in b.limits.all()}}
                for b in Budget.objects.filter(user=u).prefetch_related("limits")
            ],
            "goals": [{"id": str(g.id), "title": g.title, "target": n(g.target), "deadline": g.deadline.isoformat() if g.deadline else None, "tint": g.tint, "archived": g.archived, "createdAt": iso(g.created_at)} for g in goals],
            "goalMoves": [
                {"id": str(m.id), "goalId": str(m.goal_id), "amount": n(m.amount), "date": iso(m.occurred_at)}
                for m in SavingsContribution.objects.filter(goal__user=u).order_by("-occurred_at")
            ],
            "debts": [
                {"id": str(d.id), "kind": d.kind, "person": d.counterparty, "amount": n(d.amount), "createdAt": iso(d.created_at), "dueDate": d.due_date.isoformat() if d.due_date else None, "note": d.note}
                for d in debts
            ],
            "debtPayments": [
                {"id": str(p.id), "debtId": str(p.debt_id), "amount": n(p.amount), "date": iso(p.occurred_at), "walletId": str(p.transaction.wallet_id), "txId": str(p.transaction_id)}
                for p in DebtPayment.objects.filter(debt__user=u).select_related("transaction").order_by("-occurred_at")
            ],
            "readNotifications": list(NotificationRead.objects.filter(user=u).values_list("notice_key", flat=True)),
            "recurring": [recurring.rule_dict(r) for r in RecurringRule.objects.filter(user=u, active=True).order_by("next_date")],
            "mfa": UserMfa.objects.filter(user=u, confirmed=True).exists(),
            "kyc": kyc.summary(u),
            "referral": referrals.summary(u),
        })


# ---------------------------------------------------------------- Commandes


class Transactions(Command):
    def post(self, request):
        return self.ok(S.add_transaction(request.user, request.data).id, status.HTTP_201_CREATED)


class TransactionDetail(Command):
    def patch(self, request, pk):
        return self.ok(S.update_transaction(request.user, pk, request.data).id)

    def delete(self, request, pk):
        S.delete_transaction(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TransactionStatus(Command):
    def post(self, request, pk):
        return self.ok(S.set_transaction_status(request.user, pk, request.data.get("status")).id)


class Wallets(Command):
    def post(self, request):
        return self.ok(S.add_wallet(request.user, request.data).id, status.HTTP_201_CREATED)


class WalletDetail(Command):
    def patch(self, request, pk):
        if "archived" in request.data:
            return self.ok(S.archive_wallet(request.user, pk, bool(request.data["archived"])).id)
        return self.ok(S.rename_wallet(request.user, pk, request.data.get("name")).id)


class Transfers(Command):
    def post(self, request):
        return self.ok(S.add_transfer(request.user, request.data).id, status.HTTP_201_CREATED)


class TransferStatus(Command):
    def post(self, request, pk):
        return self.ok(S.set_transfer_status(request.user, pk, request.data.get("status")).id)


class BudgetDetail(Command):
    def put(self, request, month):
        S.set_budget(request.user, month, request.data)
        return self.ok()


class Goals(Command):
    def post(self, request):
        return self.ok(S.add_goal(request.user, request.data).id, status.HTTP_201_CREATED)


class GoalMoves(Command):
    def post(self, request, pk):
        return self.ok(S.move_goal(request.user, pk, request.data.get("amount")).id, status.HTTP_201_CREATED)


class GoalArchive(Command):
    def post(self, request, pk):
        S.archive_goal(request.user, pk)
        return self.ok()


class Debts(Command):
    def post(self, request):
        return self.ok(S.add_debt(request.user, request.data).id, status.HTTP_201_CREATED)


class DebtDetail(Command):
    def delete(self, request, pk):
        S.delete_debt(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DebtPayments(Command):
    def post(self, request, pk):
        return self.ok(S.pay_debt(request.user, pk, request.data).id, status.HTTP_201_CREATED)


class DebtPaymentDetail(Command):
    def delete(self, request, pk):
        S.undo_debt_payment(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class Categories(Command):
    def post(self, request):
        return self.ok(S.add_category(request.user, request.data).id, status.HTTP_201_CREATED)


class CategoryDetail(Command):
    def delete(self, request, pk):
        S.delete_category(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class NotificationsRead(Command):
    def post(self, request):
        keys = request.data.get("keys")
        if not isinstance(keys, list) or len(keys) > 200 or not all(isinstance(k, str) and 0 < len(k) <= 120 for k in keys):
            raise S.RuleError("Liste de notifications invalide.")
        NotificationRead.objects.bulk_create([NotificationRead(user=request.user, notice_key=k) for k in set(keys)], ignore_conflicts=True)
        return self.ok()


class Recurring(Command):
    def post(self, request):
        return self.ok(recurring.create_rule(request.user, request.data).id, status.HTTP_201_CREATED)


class RecurringDetail(Command):
    def delete(self, request, pk):
        rule = S.own(RecurringRule, request.user, pk)
        rule.active = False
        rule.save(update_fields=["active"])
        return Response(status=status.HTTP_204_NO_CONTENT)
