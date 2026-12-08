from datetime import date, timedelta
from unittest import mock

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from . import recurring
from .models import Category, RecurringRule, Transaction, Wallet


class RecurringTests(TestCase):
    def setUp(self):
        self.u = User.objects.create_user("awa@exemple.com", "Mot-de-passe-solide-1", name="Awa", is_email_verified=True)
        self.c = APIClient()
        self.c.force_authenticate(self.u)
        self.w = Wallet.objects.create(user=self.u, name="Orange", type="orange", initial_balance=100000)
        self.rent = Category.objects.create(user=self.u, name="Loyer", kind="expense")
        self.salary = Category.objects.create(user=self.u, name="Salaire", kind="income")
        self.today = timezone.localdate()

    def rule(self, **over):
        d = {"kind": "expense", "amount": 40000, "categoryId": str(self.rent.id), "walletId": str(self.w.id), "description": "Loyer",
             "frequency": "monthly", "startDate": (self.today + timedelta(days=1)).isoformat(), **over}
        return self.c.post("/api/v1/recurring/", d, format="json")

    def test_due_rules_create_transactions_once(self):
        self.assertEqual(self.rule().status_code, 201)
        r = RecurringRule.objects.get()
        later = r.next_date + timedelta(days=1)
        self.assertEqual(recurring.run_due(today=later), {"created": 1, "failed": 0})
        self.assertEqual(recurring.run_due(today=later), {"created": 0, "failed": 0})  # rien en double
        tx = Transaction.objects.get()
        self.assertEqual((tx.amount, tx.note, tx.kind), (40000, "Opération automatique", "expense"))
        r.refresh_from_db()
        self.assertEqual(r.next_date, recurring.add_month(tx.occurred_at.date(), r.day))

    def test_month_end_is_kept(self):
        self.assertEqual(recurring.add_month(date(2027, 1, 31), 31), date(2027, 2, 28))
        self.assertEqual(recurring.add_month(date(2027, 2, 28), 31), date(2027, 3, 31))
        self.assertEqual(recurring.add_month(date(2027, 12, 15), 15), date(2028, 1, 15))

    def test_catch_up_on_app_open_and_weekly(self):
        self.rule(kind="income", categoryId=str(self.salary.id), amount=5000, frequency="weekly", description="Paie")
        RecurringRule.objects.update(next_date=self.today - timedelta(days=20))
        st = self.c.get("/api/v1/state/").data  # ouvrir l'application rattrape les échéances
        self.assertEqual(Transaction.objects.filter(kind="income").count(), 3)
        self.assertGreater(date.fromisoformat(st["recurring"][0]["nextDate"]), self.today)

    def test_insufficient_funds_is_reported_not_blocking(self):
        self.rule(amount=500000)
        RecurringRule.objects.update(next_date=self.today)
        with mock.patch("notifications.webpush.notify") as warn:
            self.assertEqual(recurring.run_due(), {"created": 0, "failed": 1})
        warn.assert_called_once()
        r = RecurringRule.objects.get()
        self.assertIn("insuffisant", r.last_error.lower())
        self.assertGreater(r.next_date, self.today)

    def test_validation_and_isolation(self):
        self.assertEqual(self.rule(startDate=self.today.isoformat()).status_code, 400)
        self.assertEqual(self.rule(frequency="daily").status_code, 400)
        bob = User.objects.create_user("bob@exemple.com", "Mot-de-passe-solide-2", name="Bob", is_email_verified=True)
        b = APIClient()
        b.force_authenticate(bob)
        bw = Wallet.objects.create(user=bob, name="Cash", type="cash")
        self.assertEqual(self.rule(walletId=str(bw.id)).status_code, 404)
        rid = self.rule().data["id"]
        self.assertEqual(b.delete(f"/api/v1/recurring/{rid}/").status_code, 404)
        self.assertEqual(self.c.delete(f"/api/v1/recurring/{rid}/").status_code, 204)
        self.assertEqual(self.c.get("/api/v1/state/").data["recurring"], [])
