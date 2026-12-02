"""
Tests issus du test d'intrusion de décembre 2026 : chaque faille trouvée a son test,
pour qu'elle ne revienne jamais. Plus : mot de passe oublié, déconnexion de partout.
"""

import re
from unittest import mock

from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import PasswordResetToken, User
from accounts.tokens import issue
from finance.models import Category, Transaction, Wallet

FAST = ["django.contrib.auth.hashers.MD5PasswordHasher"]
APP = {"HTTP_X_REQUESTED_WITH": "PocketManager"}
PW = "Mot-de-passe-solide-1"


@override_settings(PASSWORD_HASHERS=FAST, EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", REFRESH_COOKIE_SECURE=False)
class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.u = User.objects.create_user("awa@exemple.com", PW, name="Awa", is_email_verified=True)
        self.c = APIClient()
        self.c.credentials(HTTP_AUTHORIZATION=f"Bearer {issue(self.u).access_token}")
        self.w = Wallet.objects.create(user=self.u, name="Espèces", type="cash", initial_balance=50000)
        self.cat = str(Category.objects.get(code="transport").id)

    def tx(self, **kw):
        return self.c.post("/api/v1/transactions/", {"kind": "expense", "amount": 100, "categoryId": self.cat, "walletId": str(self.w.id), **kw}, format="json")


class MalformedInputTests(Base):
    """Avant correction, chacune de ces requêtes provoquait une erreur 500."""

    def test_bad_dates_are_400(self):
        for bad in ["pas-une-date", {"$gt": ""}, 12345, "2026-02-30", "9999-12-31T00:00:00Z", "0001-01-01T00:00:00Z", "1999-12-31T23:00:00Z"]:
            self.assertEqual(self.tx(date=bad).status_code, 400, bad)
        self.assertEqual(Transaction.objects.count(), 0)

    def test_valid_dates(self):
        self.assertEqual(self.tx(date="2026-11-15").status_code, 201)
        self.assertEqual(self.tx(date="2026-11-15T08:30:00+01:00").status_code, 201)

    def test_non_text_fields_are_400(self):
        self.assertEqual(self.tx(description={"a": 1}).status_code, 400)
        self.assertEqual(self.tx(note=["x"]).status_code, 400)
        self.assertEqual(self.c.post("/api/v1/wallets/", {"name": 42, "type": "cash", "initial": 0}, format="json").status_code, 400)
        self.assertEqual(self.c.post("/api/v1/goals/", {"title": {"x": 1}, "target": 1000}, format="json").status_code, 400)

    def test_control_and_bidi_characters_are_removed(self):
        r = self.tx(description="Taxi\x00 ‮esrever‬ fin")
        self.assertEqual(r.status_code, 201)
        t = Transaction.objects.get()
        self.assertNotIn("\x00", t.description)
        self.assertNotIn("‮", t.description)

    def test_deeply_nested_json_is_400(self):
        r = self.c.post("/api/v1/transactions/", "[" * 5000 + "]" * 5000, content_type="application/json")
        self.assertEqual(r.status_code, 400)

    def test_bad_numbers(self):
        self.assertEqual(self.c.post("/api/v1/wallets/", {"name": "W", "type": "cash", "initial": "NaN"}, format="json").status_code, 400)
        self.assertEqual(self.c.put("/api/v1/budgets/2026-12/", {"total": "Infinity"}, format="json").status_code, 400)
        self.assertEqual(self.c.put("/api/v1/budgets/2026-12/", {"total": 1000, "limits": ["pas", "un", "objet"]}, format="json").status_code, 400)

    def test_bad_client_ref_ignored(self):
        self.assertEqual(self.tx(clientRef={"x": 1}).status_code, 201)

    def test_bad_debt_dates(self):
        r = self.c.post("/api/v1/debts/", {"kind": "debt", "person": "X", "amount": 100, "dueDate": "3000-01-01"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_unknown_api_route_is_short_json(self):
        r = self.c.get("/api/v1/nexiste-pas/")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.json()["code"], "not_found")
        self.assertNotIn("URLconf", r.content.decode())

    def test_ai_question_with_null_byte(self):
        with mock.patch("assistant.provider.chat", return_value="ok"), self.settings(AI_API_KEY="k"):
            r = self.c.post("/api/v1/ai/chat/", {"message": "Bonjour\x00 ?"}, format="json")
        self.assertEqual(r.status_code, 200)


class SessionRevocationTests(Base):
    """Avant correction, le jeton d'accès restait valable jusqu'à 10 minutes après ces actions."""

    def test_password_change_kills_existing_access_tokens(self):
        other_device = APIClient()
        other_device.credentials(HTTP_AUTHORIZATION=f"Bearer {issue(self.u).access_token}")
        r = self.c.post("/api/v1/auth/password/", {"current_password": PW, "new_password": "Nouveau-solide-42"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(other_device.get("/api/v1/state/").status_code, 401)
        # le nouvel accès rendu par la réponse fonctionne
        fresh = APIClient()
        fresh.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        self.assertEqual(fresh.get("/api/v1/state/").status_code, 200)
        self.assertTrue(any("changé" in m.subject for m in mail.outbox))

    def test_logout_everywhere(self):
        self.assertEqual(self.c.post("/api/v1/auth/logout-all/").status_code, 204)
        self.assertEqual(self.c.get("/api/v1/state/").status_code, 401)

    def test_suspension_kills_access_tokens(self):
        boss = User.objects.create_user("admin@exemple.com", PW, name="Admin", is_email_verified=True, is_staff=True)
        adm = APIClient()
        adm.credentials(HTTP_AUTHORIZATION=f"Bearer {issue(boss).access_token}")
        adm.post(f"/api/v1/admin/users/{self.u.id}/status/", {"active": False}, format="json")
        User.objects.filter(pk=self.u.pk).update(is_active=True)  # même réactivé, l'ancien jeton reste mort
        self.assertEqual(self.c.get("/api/v1/state/").status_code, 401)

    def test_old_refresh_cookie_refused_after_password_change(self):
        login = APIClient()
        login.post("/api/v1/auth/login/", {"email": "awa@exemple.com", "password": PW}, format="json")
        self.c.post("/api/v1/auth/password/", {"current_password": PW, "new_password": "Nouveau-solide-42"}, format="json")
        self.assertEqual(login.post("/api/v1/auth/refresh/", **APP).status_code, 401)


class PasswordResetTests(Base):
    def reset_token(self):
        m = re.search(r"#jeton=([A-Za-z0-9_\-]+)", mail.outbox[-1].body)
        return m.group(1)

    def test_full_reset_flow(self):
        anon = APIClient()
        r = anon.post("/api/v1/auth/password-reset/", {"email": "awa@exemple.com"}, format="json")
        self.assertEqual(r.status_code, 200)
        tok = self.reset_token()
        weak = anon.post("/api/v1/auth/password-reset/confirm/", {"token": tok, "password": "123"}, format="json")
        self.assertEqual(weak.status_code, 400)
        ok = anon.post("/api/v1/auth/password-reset/confirm/", {"token": tok, "password": "Nouveau-solide-77"}, format="json")
        self.assertEqual(ok.status_code, 200)
        self.u.refresh_from_db()
        self.assertTrue(self.u.check_password("Nouveau-solide-77"))
        self.assertEqual(self.c.get("/api/v1/state/").status_code, 401)  # anciennes sessions coupées
        again = anon.post("/api/v1/auth/password-reset/confirm/", {"token": tok, "password": "Encore-autre-88"}, format="json")
        self.assertEqual(again.status_code, 400)  # usage unique

    def test_same_answer_for_unknown_email(self):
        anon = APIClient()
        a = anon.post("/api/v1/auth/password-reset/", {"email": "personne@exemple.com"}, format="json")
        b = anon.post("/api/v1/auth/password-reset/", {"email": "awa@exemple.com"}, format="json")
        self.assertEqual((a.status_code, a.data), (b.status_code, b.data))
        self.assertEqual(len(mail.outbox), 1)

    def test_token_expires_and_only_hash_stored(self):
        anon = APIClient()
        anon.post("/api/v1/auth/password-reset/", {"email": "awa@exemple.com"}, format="json")
        tok = self.reset_token()
        row = PasswordResetToken.objects.get()
        self.assertNotEqual(row.token_hash, tok)
        from django.utils import timezone

        PasswordResetToken.objects.update(expires_at=timezone.now())
        r = anon.post("/api/v1/auth/password-reset/confirm/", {"token": tok, "password": "Nouveau-solide-77"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_new_request_kills_previous_link(self):
        anon = APIClient()
        anon.post("/api/v1/auth/password-reset/", {"email": "awa@exemple.com"}, format="json")
        first = self.reset_token()
        anon.post("/api/v1/auth/password-reset/", {"email": "awa@exemple.com"}, format="json")
        r = anon.post("/api/v1/auth/password-reset/confirm/", {"token": first, "password": "Nouveau-solide-77"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_reset_requests_are_throttled(self):
        anon = APIClient()
        codes = [anon.post("/api/v1/auth/password-reset/", {"email": "awa@exemple.com"}, format="json").status_code for _ in range(7)]
        self.assertIn(429, codes)
