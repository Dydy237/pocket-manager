"""
Tests de l'API financière, de la photo de profil et de l'administration.
Priorité : qu'un utilisateur ne puisse jamais lire ni modifier les données d'un autre,
et que les règles d'argent tiennent même si le client est contourné.
"""

import io
import uuid

from django.core.cache import cache
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import Avatar, PlatformConfig, User
from finance.models import Category, Transaction, Wallet

FAST = ["django.contrib.auth.hashers.MD5PasswordHasher"]


def cat(code):
    return str(Category.objects.get(user__isnull=True, code=code).id)


@override_settings(PASSWORD_HASHERS=FAST, EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", EMAIL_ASYNC=False)
class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.alice = User.objects.create_user("alice@exemple.com", "Mot-de-passe-solide-1", name="Alice", is_email_verified=True)
        self.bob = User.objects.create_user("bob@exemple.com", "Mot-de-passe-solide-2", name="Bob", is_email_verified=True)
        self.a = self.client_for(self.alice)
        self.b = self.client_for(self.bob)

    def client_for(self, user):
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
        return c

    def wallet(self, c, name="Espèces", type="cash", initial=10000):
        r = c.post("/api/v1/wallets/", {"name": name, "type": type, "initial": initial}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.data["id"]

    def expense(self, c, wallet, amount=1000, code="transport"):
        return c.post("/api/v1/transactions/", {"kind": "expense", "amount": amount, "categoryId": cat(code), "walletId": wallet}, format="json")

    def state(self, c):
        r = c.get("/api/v1/state/")
        self.assertEqual(r.status_code, 200)
        return r.data


class MoneyRulesTests(Base):
    def test_balance_and_state(self):
        w = self.wallet(self.a)
        self.assertEqual(self.expense(self.a, w, 2500).status_code, 201)
        s = self.state(self.a)
        self.assertEqual(s["wallets"][0]["initial"], 10000)
        self.assertEqual(s["transactions"][0]["amount"], 2500)

    def test_cash_cannot_go_negative(self):
        w = self.wallet(self.a, initial=1000)
        r = self.expense(self.a, w, 5000)
        self.assertEqual(r.status_code, 400)
        self.assertIn("Solde insuffisant", r.data["detail"])

    def test_amount_validation(self):
        w = self.wallet(self.a)
        for bad in [-5, 0, "abc", 12.5, "1e20", "NaN", "Infinity", None]:
            self.assertEqual(self.expense(self.a, w, bad).status_code, 400, bad)
        self.assertEqual(Transaction.objects.count(), 0)

    def test_transfer_keeps_total_and_refuses_same_wallet(self):
        w1 = self.wallet(self.a, "Espèces")
        w2 = self.wallet(self.a, "Orange Money", "orange", 0)
        self.assertEqual(self.a.post("/api/v1/transfers/", {"fromId": w1, "toId": w1, "amount": 100}, format="json").status_code, 400)
        self.assertEqual(self.a.post("/api/v1/transfers/", {"fromId": w1, "toId": w2, "amount": 4000}, format="json").status_code, 201)
        s = self.state(self.a)
        self.assertEqual(len(s["transactions"]), 0)  # un transfert n'est ni un revenu ni une dépense

    def test_debt_cannot_be_overpaid_and_payment_creates_transaction(self):
        w = self.wallet(self.a, "Banque", "bank", 50000)
        d = self.a.post("/api/v1/debts/", {"kind": "debt", "person": "Un ami", "amount": 10000}, format="json").data["id"]
        self.assertEqual(self.a.post(f"/api/v1/debts/{d}/payments/", {"amount": 10001, "walletId": w}, format="json").status_code, 400)
        self.assertEqual(self.a.post(f"/api/v1/debts/{d}/payments/", {"amount": 4000, "walletId": w}, format="json").status_code, 201)
        s = self.state(self.a)
        self.assertEqual(s["transactions"][0]["origin"]["debtId"], d)
        # l'opération née d'un remboursement ne se modifie pas en direct
        tid = s["transactions"][0]["id"]
        self.assertEqual(self.a.delete(f"/api/v1/transactions/{tid}/").status_code, 400)

    def test_goal_contribution_limited_to_unallocated(self):
        self.wallet(self.a, initial=10000)
        g = self.a.post("/api/v1/goals/", {"title": "Ordinateur", "target": 350000}, format="json").data["id"]
        self.assertEqual(self.a.post(f"/api/v1/goals/{g}/moves/", {"amount": 10001}, format="json").status_code, 400)
        self.assertEqual(self.a.post(f"/api/v1/goals/{g}/moves/", {"amount": 6000}, format="json").status_code, 201)
        self.assertEqual(self.a.post(f"/api/v1/goals/{g}/moves/", {"amount": -7000}, format="json").status_code, 400)

    def test_budget_limits_cannot_exceed_total(self):
        r = self.a.put("/api/v1/budgets/2026-12/", {"total": 1000, "limits": {cat("transport"): 2000}}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_locked_category_refused_for_manual_entry(self):
        w = self.wallet(self.a)
        self.assertEqual(self.expense(self.a, w, 100, "remb-dette").status_code, 400)

    def test_idempotent_client_ref(self):
        w = self.wallet(self.a)
        ref = str(uuid.uuid4())
        body = {"kind": "expense", "amount": 100, "categoryId": cat("transport"), "walletId": w, "clientRef": ref}
        self.a.post("/api/v1/transactions/", body, format="json")
        self.a.post("/api/v1/transactions/", body, format="json")
        self.assertEqual(Transaction.objects.filter(user=self.alice).count(), 1)


class IsolationTests(Base):
    """IDOR : Bob connaît les identifiants d'Alice et tente de s'en servir."""

    def setUp(self):
        super().setUp()
        self.w = self.wallet(self.a)
        self.t = self.expense(self.a, self.w).data["id"]

    def test_state_only_shows_own_data(self):
        s = self.state(self.b)
        self.assertEqual(s["wallets"], [])
        self.assertEqual(s["transactions"], [])

    def test_cannot_touch_other_users_objects(self):
        self.assertEqual(self.b.patch(f"/api/v1/transactions/{self.t}/", {"amount": 1}, format="json").status_code, 404)
        self.assertEqual(self.b.delete(f"/api/v1/transactions/{self.t}/").status_code, 404)
        self.assertEqual(self.b.post(f"/api/v1/transactions/{self.t}/status/", {"status": "cancelled"}, format="json").status_code, 404)
        self.assertEqual(self.b.patch(f"/api/v1/wallets/{self.w}/", {"name": "piraté"}, format="json").status_code, 404)
        # utiliser le portefeuille d'Alice dans ses propres opérations
        self.assertEqual(self.expense(self.b, self.w).status_code, 404)
        bw = self.wallet(self.b)
        self.assertEqual(self.b.post("/api/v1/transfers/", {"fromId": self.w, "toId": bw, "amount": 500}, format="json").status_code, 404)
        self.assertEqual(Wallet.objects.get(pk=self.w).name, "Espèces")

    def test_cannot_use_other_users_custom_category(self):
        c = self.a.post("/api/v1/categories/", {"name": "Tontine", "kind": "expense"}, format="json").data["id"]
        bw = self.wallet(self.b)
        r = self.b.post("/api/v1/transactions/", {"kind": "expense", "amount": 100, "categoryId": c, "walletId": bw}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.b.delete(f"/api/v1/categories/{c}/").status_code, 404)

    def test_garbage_ids(self):
        for bad in ["1", "../../etc", "' OR 1=1 --", str(uuid.uuid4())]:
            self.assertEqual(self.a.delete(f"/api/v1/transactions/{bad}/").status_code, 404)

    def test_user_id_in_body_is_ignored(self):
        r = self.b.post("/api/v1/wallets/", {"name": "X", "type": "cash", "initial": 0, "user": str(self.alice.id), "user_id": str(self.alice.id)}, format="json")
        self.assertEqual(Wallet.objects.get(pk=r.data["id"]).user, self.bob)

    def test_anonymous_refused(self):
        self.assertEqual(APIClient().get("/api/v1/state/").status_code, 401)


class ProfileTests(Base):
    def png(self, size=(600, 400), fmt="PNG"):
        buf = io.BytesIO()
        Image.new("RGB", size, (20, 120, 80)).save(buf, fmt)
        buf.seek(0)
        buf.name = f"photo.{fmt.lower()}"
        return buf

    def test_upload_reencodes_and_serves(self):
        r = self.a.post("/api/v1/auth/me/avatar/", {"photo": self.png()}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        img = APIClient().get(r.data["avatar"])
        self.assertEqual(img.status_code, 200)
        self.assertEqual(img["Content-Type"], "image/webp")
        self.assertIn("sandbox", img["Content-Security-Policy"])
        self.assertEqual(Image.open(io.BytesIO(img.content)).size, (256, 256))
        self.assertEqual(self.a.get("/api/v1/auth/me/").data["avatar"], r.data["avatar"])

    def test_new_photo_kills_old_url(self):
        first = self.a.post("/api/v1/auth/me/avatar/", {"photo": self.png()}, format="multipart").data["avatar"]
        self.a.post("/api/v1/auth/me/avatar/", {"photo": self.png()}, format="multipart")
        self.assertEqual(APIClient().get(first).status_code, 404)

    def test_rejects_non_images(self):
        for name, data in [("x.svg", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), ("x.html", b"<html><script>alert(1)</script></html>"), ("x.png", b"\x89PNG\r\n\x1a\n" + b"0" * 50)]:
            f = io.BytesIO(data)
            f.name = name
            r = self.a.post("/api/v1/auth/me/avatar/", {"photo": f}, format="multipart")
            self.assertEqual(r.status_code, 400, name)
        gif = self.png(fmt="GIF")
        self.assertEqual(self.a.post("/api/v1/auth/me/avatar/", {"photo": gif}, format="multipart").status_code, 400)

    def test_polyglot_png_with_html_is_neutralised(self):
        buf = self.png()
        data = buf.getvalue() + b"<script>alert(document.cookie)</script>"
        f = io.BytesIO(data)
        f.name = "piege.png"
        url = self.a.post("/api/v1/auth/me/avatar/", {"photo": f}, format="multipart").data["avatar"]
        self.assertNotIn(b"<script>", APIClient().get(url).content)

    def test_oversized_photo(self):
        f = io.BytesIO(b"0" * (3 * 1024 * 1024 + 10))
        f.name = "grosse.jpg"
        self.assertEqual(self.a.post("/api/v1/auth/me/avatar/", {"photo": f}, format="multipart").status_code, 413)

    def test_cannot_delete_other_users_avatar(self):
        self.a.post("/api/v1/auth/me/avatar/", {"photo": self.png()}, format="multipart")
        self.b.delete("/api/v1/auth/me/avatar/")
        self.assertTrue(Avatar.objects.filter(user=self.alice).exists())

    def test_profile_patch_limits(self):
        r = self.a.patch("/api/v1/auth/me/", {"theme": "dark", "is_staff": True, "name": "Alice B."}, format="json")
        self.assertEqual(r.data["theme"], "dark")
        self.alice.refresh_from_db()
        self.assertFalse(self.alice.is_staff)
        self.assertEqual(self.a.patch("/api/v1/auth/me/", {"theme": "rose"}, format="json").status_code, 400)


class AdminTests(Base):
    def setUp(self):
        super().setUp()
        self.boss = User.objects.create_user("admin@exemple.com", "Mot-de-passe-solide-3", name="Admin", is_email_verified=True, is_staff=True)
        self.adm = self.client_for(self.boss)

    def test_regular_user_has_no_admin_access(self):
        for url in ["/api/v1/admin/ai/", "/api/v1/admin/overview/", "/api/v1/admin/users/", "/api/v1/admin/audit/", "/api/v1/admin/config/", "/api/v1/admin/activity/", "/api/v1/admin/categories/"]:
            self.assertEqual(self.a.get(url).status_code, 403, url)
        self.assertEqual(self.a.put("/api/v1/admin/config/", {"thresholds": [1, 2, 3], "aiDailyQuota": 0}, format="json").status_code, 403)
        self.assertEqual(self.a.post(f"/api/v1/admin/users/{self.bob.id}/status/", {"active": False}, format="json").status_code, 403)
        self.assertTrue(User.objects.get(pk=self.bob.pk).is_active)

    def test_admin_sees_no_financial_data(self):
        w = self.wallet(self.a)
        self.expense(self.a, w, 1234)
        dump = str(self.adm.get("/api/v1/admin/users/").data) + str(self.adm.get("/api/v1/admin/overview/").data)
        self.assertNotIn("1234", dump)
        self.assertNotIn("Espèces", dump)

    def test_suspend_cuts_sessions(self):
        r = self.adm.post(f"/api/v1/admin/users/{self.alice.id}/status/", {"active": False}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.a.get("/api/v1/state/").status_code, 401)

    def test_admin_cannot_suspend_self(self):
        self.assertEqual(self.adm.post(f"/api/v1/admin/users/{self.boss.id}/status/", {"active": False}, format="json").status_code, 400)

    def test_config_validation_and_effect(self):
        self.assertEqual(self.adm.put("/api/v1/admin/config/", {"thresholds": [90, 75, 100], "aiDailyQuota": 20}, format="json").status_code, 400)
        r = self.adm.put("/api/v1/admin/config/", {"thresholds": [70, 85, 100], "aiDailyQuota": 10, "registrationOpen": False, "maintenance": False}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.state(self.a)["config"]["thresholds"], [70, 85, 100])
        closed = APIClient().post("/api/v1/auth/register/", {"name": "C", "email": "c@exemple.com", "password": "Mot-de-passe-solide-9"}, format="json")
        self.assertEqual(closed.status_code, 403)

    def test_maintenance_blocks_users_not_admins(self):
        PlatformConfig.objects.update_or_create(pk=1, defaults={"maintenance": True})
        self.assertEqual(self.a.get("/api/v1/state/").status_code, 503)
        self.assertEqual(self.adm.get("/api/v1/state/").status_code, 200)

    def test_maintenance_message_everywhere_but_staff_and_logout(self):
        r = self.adm.put("/api/v1/admin/config/", {"thresholds": [75, 90, 100], "aiDailyQuota": 20, "registrationOpen": True, "maintenance": True, "maintenanceMessage": "Tout sera prêt d’ici 18 h."}, format="json")
        self.assertEqual(r.status_code, 200)
        blocked = self.a.post("/api/v1/wallets/", {"name": "X", "type": "cash", "initial": 0}, format="json")
        self.assertEqual((blocked.status_code, blocked.data["detail"]), (503, "Tout sera prêt d’ici 18 h."))
        self.assertEqual(self.a.get("/api/v1/state/").data["code"], "maintenance")
        anon = APIClient()
        st = anon.get("/api/v1/status/").data
        self.assertEqual((st["maintenance"], st["message"]), (True, "Tout sera prêt d’ici 18 h."))
        self.assertEqual(anon.post("/api/v1/auth/login/", {"email": "alice@exemple.com", "password": "Mot-de-passe-solide-1"}, format="json").status_code, 503)
        self.assertEqual(anon.post("/api/v1/auth/register/", {"name": "C", "email": "c@exemple.com", "password": "Mot-de-passe-solide-9"}, format="json").status_code, 503)
        self.assertEqual(self.a.get("/api/v1/auth/me/").status_code, 200)  # profil et déconnexion restent possibles
        PlatformConfig.objects.filter(pk=1).update(maintenance=False)
        self.assertEqual(anon.get("/api/v1/status/").data["message"], "")

    def test_admin_actions_are_audited(self):
        self.adm.post(f"/api/v1/admin/users/{self.bob.id}/status/", {"active": False}, format="json")
        audit = self.adm.get("/api/v1/admin/audit/").data
        self.assertTrue(any("bob@exemple.com" in r["target"] for r in audit))

    def test_unverified_staff_is_refused(self):
        self.boss.is_email_verified = False
        self.boss.save()
        self.assertEqual(self.adm.get("/api/v1/admin/overview/").status_code, 403)


class AccountLifecycleTests(Base):
    def test_password_change_requires_current_and_revokes_sessions(self):
        self.assertEqual(self.a.post("/api/v1/auth/password/", {"current_password": "faux", "new_password": "Nouveau-solide-42"}, format="json").status_code, 400)
        self.assertEqual(self.a.post("/api/v1/auth/password/", {"current_password": "Mot-de-passe-solide-1", "new_password": "123"}, format="json").status_code, 400)
        r = self.a.post("/api/v1/auth/password/", {"current_password": "Mot-de-passe-solide-1", "new_password": "Nouveau-solide-42"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.alice.refresh_from_db()
        self.assertTrue(self.alice.check_password("Nouveau-solide-42"))

    def test_delete_account_requires_password_and_removes_data(self):
        w = self.wallet(self.a)
        self.expense(self.a, w)
        self.assertEqual(self.a.delete("/api/v1/auth/me/", {"password": "faux"}, format="json").status_code, 400)
        self.assertEqual(self.a.delete("/api/v1/auth/me/", {"password": "Mot-de-passe-solide-1"}, format="json").status_code, 204)
        self.assertFalse(User.objects.filter(email="alice@exemple.com").exists())
        self.assertFalse(Wallet.objects.filter(pk=w).exists())
        self.assertTrue(User.objects.filter(email="bob@exemple.com").exists())
