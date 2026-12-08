import time

from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from . import mfa
from .models import User, UserMfa

PW = "Mot-de-passe-solide-1"


@override_settings(EMAIL_ASYNC=False)
class MfaTests(TestCase):
    def setUp(self):
        cache.clear()
        self.u = User.objects.create_user("boss@exemple.com", PW, name="Boss", is_email_verified=True, is_staff=True)
        self.c = APIClient()
        self.c.force_authenticate(self.u)

    def enable(self):
        sec = self.c.post("/api/v1/auth/mfa/setup/").data["secret"].replace(" ", "")
        code = mfa.code_at(sec, int(time.time()) // 30)
        r = self.c.post("/api/v1/auth/mfa/confirm/", {"code": code}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        return sec, r.data["backupCodes"]

    def login(self):
        return APIClient().post("/api/v1/auth/login/", {"email": self.u.email, "password": PW}, format="json")

    def test_rfc6238_vector(self):
        # Vecteur officiel RFC 6238 (secret ASCII « 12345678901234567890 », T = 59 s) : 94287082 -> 287082 sur 6 chiffres.
        import base64

        sec = base64.b32encode(b"12345678901234567890").decode()
        self.assertEqual(mfa.code_at(sec, 59 // 30), "287082")

    def test_setup_shows_qr_and_stores_encrypted_secret(self):
        r = self.c.post("/api/v1/auth/mfa/setup/")
        self.assertTrue(r.data["qr"].startswith("data:image/svg+xml;base64,"))
        raw = bytes(UserMfa.objects.get(user=self.u).secret)
        self.assertNotIn(r.data["secret"].replace(" ", "").encode(), raw)
        self.assertFalse(mfa.enabled(self.u))  # pas actif avant confirmation
        self.assertEqual(self.c.post("/api/v1/auth/mfa/confirm/", {"code": "000000"}, format="json").status_code, 400)

    def test_two_step_login_and_replay(self):
        sec, backups = self.enable()
        first = self.login()
        self.assertEqual((first.status_code, first.data["code"]), (403, "otp_required"))
        self.assertNotIn("access", first.data)
        ticket = first.data["ticket"]
        anon = APIClient()
        self.assertEqual(anon.post("/api/v1/auth/login/otp/", {"ticket": ticket, "otp": "123456"}, format="json").status_code, 401)
        self.assertEqual(anon.post("/api/v1/auth/login/otp/", {"ticket": "faux", "otp": "123456"}, format="json").status_code, 401)
        code = mfa.code_at(sec, int(time.time()) // 30 + 1)  # pas suivant : jamais utilisé
        ok = anon.post("/api/v1/auth/login/otp/", {"ticket": ticket, "otp": code}, format="json")
        self.assertEqual(ok.status_code, 200, ok.data)
        self.assertIn("access", ok.data)
        again = APIClient().post("/api/v1/auth/login/otp/", {"ticket": self.login().data["ticket"], "otp": code}, format="json")
        self.assertEqual(again.status_code, 401)  # un code ne resert pas
        bk = APIClient().post("/api/v1/auth/login/otp/", {"ticket": self.login().data["ticket"], "otp": backups[0]}, format="json")
        self.assertEqual(bk.status_code, 200)
        bk2 = APIClient().post("/api/v1/auth/login/otp/", {"ticket": self.login().data["ticket"], "otp": backups[0]}, format="json")
        self.assertEqual(bk2.status_code, 401)  # code de secours à usage unique

    def test_brute_force_is_stopped(self):
        self.enable()
        ticket = self.login().data["ticket"]
        anon = APIClient()
        for _ in range(mfa.MAX_FAILS):
            anon.post("/api/v1/auth/login/otp/", {"ticket": ticket, "otp": "000000"}, format="json")
        self.assertEqual(anon.post("/api/v1/auth/login/otp/", {"ticket": ticket, "otp": "000000"}, format="json").status_code, 429)

    def test_password_change_invalidates_pending_ticket(self):
        self.enable()
        ticket = self.login().data["ticket"]
        User.objects.filter(pk=self.u.pk).update(session_version=self.u.session_version + 1)
        sec = mfa.secret_of(UserMfa.objects.get(user=self.u))
        r = APIClient().post("/api/v1/auth/login/otp/", {"ticket": ticket, "otp": mfa.code_at(sec, int(time.time()) // 30)}, format="json")
        self.assertEqual(r.status_code, 401)

    @override_settings(ADMIN_REQUIRE_MFA=True)
    def test_admin_requires_mfa(self):
        r = self.c.get("/api/v1/admin/overview/")
        self.assertEqual((r.status_code, r.data["code"]), (403, "mfa_required"))
        self.enable()
        self.assertEqual(self.c.get("/api/v1/admin/overview/").status_code, 200)

    def test_disable_needs_password_and_code(self):
        sec, _ = self.enable()
        self.assertEqual(self.c.post("/api/v1/auth/mfa/disable/", {"password": "faux", "code": "000000"}, format="json").status_code, 400)
        code = mfa.code_at(sec, int(time.time()) // 30 + 1)
        self.assertEqual(self.c.post("/api/v1/auth/mfa/disable/", {"password": PW, "code": code}, format="json").status_code, 200)
        self.assertFalse(mfa.enabled(self.u))
        self.assertEqual(self.login().status_code, 200)
