"""
Tests de l'authentification : le parcours normal, puis les attaques connues.
Lancer : python manage.py test
"""

import re
import time
from datetime import timedelta

import jwt
from django.core import mail
from django.core.cache import cache
from django.db import IntegrityError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import EmailVerificationToken, SecurityEvent, User

FAST_HASH = ["django.contrib.auth.hashers.MD5PasswordHasher"]  # tests rapides ; Argon2 en vrai
APP = {"HTTP_X_REQUESTED_WITH": "PocketManager"}
GOOD_PW = "Kribi-Plage-2026!"


def token_from_mail(message) -> str:
    m = re.search(r"#jeton=([A-Za-z0-9_\-]+)", message.body)
    assert m, "lien de vérification absent de l'e-mail"
    return m.group(1)


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", EMAIL_ASYNC=False, PASSWORD_HASHERS=FAST_HASH, REFRESH_COOKIE_SECURE=False)
class AuthBase(TestCase):
    def setUp(self):
        cache.clear()  # remet les compteurs de limitation à zéro
        self.c = APIClient()

    def register(self, email="awa@exemple.com", password=GOOD_PW, name="Awa"):
        return self.c.post("/api/v1/auth/register/", {"name": name, "email": email, "password": password}, format="json")

    def verified_user(self, email="awa@exemple.com"):
        self.register(email=email)
        self.c.post("/api/v1/auth/verify-email/", {"token": token_from_mail(mail.outbox[-1])}, format="json")
        mail.outbox.clear()
        return User.objects.get(email=email)

    def login(self, email="awa@exemple.com", password=GOOD_PW):
        return self.c.post("/api/v1/auth/login/", {"email": email, "password": password}, format="json")


# ---------------------------------------------------------------- Parcours normal


class HappyPathTests(AuthBase):
    def test_register_sends_verification_and_creates_unverified_user(self):
        r = self.register()
        self.assertEqual(r.status_code, 201)
        u = User.objects.get(email="awa@exemple.com")
        self.assertFalse(u.is_email_verified)
        self.assertTrue(u.password.startswith("md5$"))  # haché, jamais en clair
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Confirmez", mail.outbox[0].subject)
        self.assertTrue(mail.outbox[0].alternatives, "version HTML attendue")

    def test_verify_activates_and_sends_confirmation(self):
        self.register()
        r = self.c.post("/api/v1/auth/verify-email/", {"token": token_from_mail(mail.outbox[0])}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(User.objects.get(email="awa@exemple.com").is_email_verified)
        self.assertEqual(mail.outbox[-1].subject, "Votre compte PocketManager est activé")

    def test_login_refresh_logout(self):
        self.verified_user()
        r = self.login()
        self.assertEqual(r.status_code, 200)
        self.assertIn("access", r.data)
        self.assertNotIn("refresh", r.data)  # le jeton de rafraîchissement ne passe que par le cookie
        cookie = r.cookies["pm_refresh"]
        self.assertTrue(cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Strict")
        self.assertEqual(cookie["path"], "/api/v1/auth/")

        self.c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        me = self.c.get("/api/v1/auth/me/")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.data["email"], "awa@exemple.com")

        r2 = self.c.post("/api/v1/auth/refresh/", **APP)
        self.assertEqual(r2.status_code, 200)
        self.assertNotEqual(r2.cookies["pm_refresh"].value, cookie.value)  # rotation

        out = self.c.post("/api/v1/auth/logout/", **APP)
        self.assertEqual(out.status_code, 204)
        self.assertEqual(self.c.post("/api/v1/auth/refresh/", **APP).status_code, 401)

    def test_resend_keeps_recent_links_valid(self):
        # Cas réel : on demande un nouvel e-mail, puis on clique le lien du premier. Ça doit marcher.
        self.register()
        first = token_from_mail(mail.outbox[0])
        r = self.c.post("/api/v1/auth/resend-verification/", {"email": "awa@exemple.com"}, format="json")
        self.assertEqual(r.status_code, 200)
        second = token_from_mail(mail.outbox[-1])
        self.assertNotEqual(first, second)
        self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": first}, format="json").status_code, 200)
        self.assertTrue(User.objects.get().is_email_verified)
        # l'autre lien répond « déjà activé », sans erreur
        again = self.c.post("/api/v1/auth/verify-email/", {"token": second}, format="json")
        self.assertEqual((again.status_code, again.data["code"]), (200, "already_verified"))

    def test_only_three_most_recent_links_stay_valid(self):
        self.register()
        tokens = [token_from_mail(mail.outbox[0])]
        for _ in range(3):
            self.c.post("/api/v1/auth/resend-verification/", {"email": "awa@exemple.com"}, format="json")
            tokens.append(token_from_mail(mail.outbox[-1]))
        self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": tokens[0]}, format="json").status_code, 400)
        self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": tokens[1]}, format="json").status_code, 200)

    def test_second_click_says_already_verified(self):
        self.register()
        tok = token_from_mail(mail.outbox[0])
        self.c.post("/api/v1/auth/verify-email/", {"token": tok}, format="json")
        r = self.c.post("/api/v1/auth/verify-email/", {"token": tok}, format="json")
        self.assertEqual((r.status_code, r.data["code"]), (200, "already_verified"))
        self.assertEqual(sum("activé" in m.subject for m in mail.outbox), 1)  # un seul e-mail d'activation


# ---------------------------------------------------------------- Sécurité


class AccountEnumerationTests(AuthBase):
    def test_register_same_response_for_existing_email(self):
        a = self.register(email="a@exemple.com")
        self.verified_user(email="b@exemple.com")
        b = self.register(email="b@exemple.com")
        self.assertEqual((a.status_code, a.data), (b.status_code, b.data))
        self.assertEqual(User.objects.filter(email="b@exemple.com").count(), 1)
        self.assertIn("déjà", mail.outbox[-1].body)  # le vrai titulaire est prévenu

    def test_login_same_error_unknown_email_or_wrong_password(self):
        self.verified_user()
        unknown = self.login(email="personne@exemple.com")
        wrong = self.login(password="mauvais-mot-de-passe")
        self.assertEqual(unknown.status_code, 401)
        self.assertEqual(unknown.data, wrong.data)

    def test_resend_same_response_unknown_email(self):
        r1 = self.c.post("/api/v1/auth/resend-verification/", {"email": "personne@exemple.com"}, format="json")
        self.register()
        r2 = self.c.post("/api/v1/auth/resend-verification/", {"email": "awa@exemple.com"}, format="json")
        self.assertEqual(r1.data, r2.data)

    def test_email_case_and_spaces_cannot_create_duplicate(self):
        self.register(email="awa@exemple.com")
        self.register(email="  AWA@Exemple.COM ")
        self.assertEqual(User.objects.filter(email__iexact="awa@exemple.com").count(), 1)

    def test_database_refuses_case_duplicate(self):
        User.objects.create_user(email="x@exemple.com", password=GOOD_PW, name="X")
        with self.assertRaises(IntegrityError):
            User.objects.bulk_create([User(email="X@EXEMPLE.COM", name="X2")])


class VerificationTokenTests(AuthBase):
    def test_unverified_cannot_login(self):
        self.register()
        r = self.login()
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.data["code"], "email_not_verified")
        self.assertNotIn("access", r.data)

    def test_token_single_use(self):
        # Après usage, le jeton n'active plus rien : il ne peut servir à réactiver un compte désactivé.
        self.register()
        tok = token_from_mail(mail.outbox[0])
        self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": tok}, format="json").status_code, 200)
        User.objects.update(is_email_verified=False)
        self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": tok}, format="json").status_code, 400)
        self.assertFalse(User.objects.get().is_email_verified)

    def test_dev_mailbox_writes_clickable_link(self):
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as d, self.settings(EMAIL_BACKEND="accounts.mail_dev.DevMailboxBackend", EMAIL_FILE_PATH=d):
            self.register(email="dev@exemple.com")
            files = list(Path(d).glob("*.html"))
            self.assertEqual(len(files), 1)
            content = files[0].read_text(encoding="utf-8")
            self.assertNotIn("=3D", content)  # le défaut d'origine : lien abîmé par l'encodage
            tok = re.search(r"#jeton=([A-Za-z0-9_\-]+)", content).group(1)
            self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": tok}, format="json").status_code, 200)

    def test_token_expires(self):
        self.register()
        tok = token_from_mail(mail.outbox[0])
        EmailVerificationToken.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.c.post("/api/v1/auth/verify-email/", {"token": tok}, format="json").status_code, 400)
        self.assertFalse(User.objects.get().is_email_verified)

    def test_token_stored_hashed_only(self):
        self.register()
        tok = token_from_mail(mail.outbox[0])
        row = EmailVerificationToken.objects.get()
        self.assertNotEqual(row.token_hash, tok)
        self.assertEqual(len(row.token_hash), 64)

    def test_forged_tokens_rejected(self):
        for bad in ["a" * 43, "' OR '1'='1' --xxxxxxxxxxxx", "../../etc/passwd/xxxxxxxxxxxx", "%00" * 10]:
            r = self.c.post("/api/v1/auth/verify-email/", {"token": bad}, format="json")
            self.assertEqual(r.status_code, 400, bad)

    def test_link_puts_token_in_fragment(self):
        self.register()
        self.assertRegex(mail.outbox[0].body, r"/verifier-email\.html#jeton=")


class PasswordPolicyTests(AuthBase):
    def test_weak_passwords_rejected(self):
        for pw in ["123", "12345678", "password", "motdepasse", "awa@exemple.com"]:
            r = self.register(password=pw)
            self.assertEqual(r.status_code, 400, pw)
            self.assertIn("password", r.data["fields"])
        self.assertEqual(User.objects.count(), 0)
        self.assertEqual(len(mail.outbox), 0)

    def test_password_never_returned(self):
        self.verified_user()
        r = self.login()
        self.assertNotIn("password", str(r.data))


class MassAssignmentTests(AuthBase):
    def test_register_ignores_privilege_fields(self):
        self.c.post("/api/v1/auth/register/", {"name": "Eve", "email": "eve@exemple.com", "password": GOOD_PW, "is_staff": True, "is_superuser": True, "is_email_verified": True}, format="json")
        u = User.objects.get(email="eve@exemple.com")
        self.assertFalse(u.is_staff or u.is_superuser or u.is_email_verified)

    def test_me_patch_cannot_escalate_or_change_email(self):
        self.verified_user()
        self.c.credentials(HTTP_AUTHORIZATION=f"Bearer {self.login().data['access']}")
        self.c.patch("/api/v1/auth/me/", {"is_staff": True, "email": "autre@exemple.com", "is_email_verified": False, "name": "Awa N."}, format="json")
        u = User.objects.get()
        self.assertFalse(u.is_staff)
        self.assertEqual(u.email, "awa@exemple.com")
        self.assertTrue(u.is_email_verified)
        self.assertEqual(u.name, "Awa N.")

    def test_name_rejects_markup(self):
        r = self.register(name="<script>alert(1)</script>")
        self.assertEqual(r.status_code, 400)


class JWTTests(AuthBase):
    def setUp(self):
        super().setUp()
        self.user = self.verified_user()
        self.access = self.login().data["access"]

    def call_me(self, token):
        return APIClient().get("/api/v1/auth/me/", HTTP_AUTHORIZATION=f"Bearer {token}")

    def test_no_token(self):
        self.assertEqual(APIClient().get("/api/v1/auth/me/").status_code, 401)

    def test_alg_none_rejected(self):
        claims = jwt.decode(self.access, options={"verify_signature": False})
        forged = jwt.encode(claims, key="", algorithm="none")
        self.assertEqual(self.call_me(forged).status_code, 401)

    def test_wrong_key_rejected(self):
        claims = jwt.decode(self.access, options={"verify_signature": False})
        forged = jwt.encode(claims, key="cle-devinee-par-un-attaquant-assez-longue-pour-hs256", algorithm="HS256")
        self.assertEqual(self.call_me(forged).status_code, 401)

    def test_tampered_subject_rejected(self):
        other = User.objects.create_user(email="cible@exemple.com", password=GOOD_PW, name="Cible", is_email_verified=True)
        head, body, sig = self.access.split(".")
        claims = jwt.decode(self.access, options={"verify_signature": False})
        claims["sub"] = str(other.id)
        fake_body = jwt.encode(claims, "x", algorithm="HS256").split(".")[1]
        self.assertEqual(self.call_me(f"{head}.{fake_body}.{sig}").status_code, 401)

    def test_expired_rejected(self):
        with self.settings():
            from rest_framework_simplejwt.tokens import AccessToken

            t = AccessToken.for_user(self.user)
            t.set_exp(lifetime=-timedelta(minutes=5))
            self.assertEqual(self.call_me(str(t)).status_code, 401)

    def test_refresh_token_cannot_be_used_as_access(self):
        refresh_value = self.c.cookies["pm_refresh"].value
        self.assertEqual(self.call_me(refresh_value).status_code, 401)

    def test_token_has_audience_and_issuer(self):
        claims = jwt.decode(self.access, options={"verify_signature": False})
        self.assertEqual(claims["aud"], "pocketmanager-api")
        self.assertEqual(claims["iss"], "pocketmanager")
        self.assertNotIn("email", claims)  # aucune donnée personnelle dans le jeton

    def test_deactivated_user_loses_access(self):
        User.objects.filter(id=self.user.id).update(is_active=False)
        self.assertEqual(self.call_me(self.access).status_code, 401)
        self.assertEqual(self.c.post("/api/v1/auth/refresh/", **APP).status_code, 401)


class RefreshSecurityTests(AuthBase):
    def test_refresh_requires_app_header(self):
        self.verified_user()
        self.login()
        self.assertEqual(self.c.post("/api/v1/auth/refresh/").status_code, 403)

    def test_refresh_reuse_revokes_everything(self):
        self.verified_user()
        self.login()
        stolen = self.c.cookies["pm_refresh"].value
        self.assertEqual(self.c.post("/api/v1/auth/refresh/", **APP).status_code, 200)  # le vrai client tourne le jeton
        legit = self.c.cookies["pm_refresh"].value
        thief = APIClient()
        thief.cookies["pm_refresh"] = stolen
        self.assertEqual(thief.post("/api/v1/auth/refresh/", **APP).status_code, 401)
        self.assertTrue(SecurityEvent.objects.filter(kind="refresh_reuse").exists())
        # la session légitime est coupée aussi : l'utilisateur doit se reconnecter
        self.c.cookies["pm_refresh"] = legit
        self.assertEqual(self.c.post("/api/v1/auth/refresh/", **APP).status_code, 401)

    def test_garbage_cookie(self):
        self.c.cookies["pm_refresh"] = "pas.un.jwt"
        self.assertEqual(self.c.post("/api/v1/auth/refresh/", **APP).status_code, 401)


class ThrottleTests(AuthBase):
    def test_login_bruteforce_is_throttled(self):
        self.verified_user()
        codes = [self.login(password=f"essai-{i}").status_code for i in range(12)]
        self.assertIn(429, codes)
        # même le bon mot de passe est bloqué pendant la pause
        self.assertEqual(self.login().status_code, 429)

    def test_register_flood_is_throttled(self):
        codes = [self.register(email=f"u{i}@exemple.com").status_code for i in range(7)]
        self.assertIn(429, codes)
        self.assertLessEqual(len(mail.outbox), 5)

    def test_spoofed_forwarded_for_does_not_bypass(self):
        self.verified_user()
        codes = [self.c.post("/api/v1/auth/login/", {"email": "awa@exemple.com", "password": f"x{i}"}, format="json", HTTP_X_FORWARDED_FOR=f"10.0.0.{i}").status_code for i in range(12)]
        self.assertIn(429, codes)


class InputHardeningTests(AuthBase):
    def test_sql_injection_payloads_in_login(self):
        self.verified_user()
        for payload in ["' OR 1=1 --", "awa@exemple.com' --", '" OR ""="']:
            r = self.c.post("/api/v1/auth/login/", {"email": payload, "password": payload}, format="json")
            self.assertIn(r.status_code, (400, 401))
            self.assertNotIn("access", r.data)

    def test_oversized_body_rejected(self):
        r = self.c.post("/api/v1/auth/register/", {"name": "A" * 2_000_000, "email": "big@exemple.com", "password": GOOD_PW}, format="json")
        self.assertIn(r.status_code, (400, 413))
        self.assertFalse(User.objects.filter(email="big@exemple.com").exists())

    def test_form_encoding_refused(self):
        r = self.c.post("/api/v1/auth/login/", {"email": "a@exemple.com", "password": "x"})  # multipart
        self.assertEqual(r.status_code, 415)

    def test_errors_do_not_leak_internals(self):
        r = self.c.post("/api/v1/auth/login/", "{pas du json", content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertNotIn("Traceback", str(r.content))


class HeadersTests(AuthBase):
    def test_security_headers(self):
        r = self.c.get("/api/v1/health/")
        self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(r.headers.get("X-Frame-Options"), "DENY")
        self.assertEqual(r.headers.get("Referrer-Policy"), "same-origin")

    def test_cors_only_for_frontend(self):
        ok = self.c.options("/api/v1/auth/login/", HTTP_ORIGIN="http://localhost:5173", HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST")
        bad = self.c.options("/api/v1/auth/login/", HTTP_ORIGIN="https://site-pirate.example", HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST")
        self.assertEqual(ok.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173")
        self.assertIsNone(bad.headers.get("Access-Control-Allow-Origin"))


class TimingTests(AuthBase):
    @override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.Argon2PasswordHasher"])
    def test_unknown_email_takes_comparable_time(self):
        User.objects.create_user(email="awa@exemple.com", password=GOOD_PW, name="Awa", is_email_verified=True)
        import accounts.views as v
        from django.contrib.auth.hashers import make_password

        v.DUMMY_HASH = make_password("x")  # empreinte factice au même algorithme que les vrais comptes

        def t(email):
            cache.clear()
            s = time.perf_counter()
            self.login(email=email, password="mauvais-mot-de-passe")
            return time.perf_counter() - s

        known = min(t("awa@exemple.com") for _ in range(3))
        unknown = min(t("personne@exemple.com") for _ in range(3))
        self.assertLess(abs(known - unknown) / max(known, unknown), 0.6)
