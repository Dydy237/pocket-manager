from django.core import mail
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import EmailVerificationToken, User


@override_settings(EMAIL_ASYNC=False)
class EnglishAccountTests(TestCase):
    def register(self, lang):
        return APIClient().post("/api/v1/auth/register/", {"name": "Grace Mbah", "email": f"{lang}@example.com", "password": "Mot-de-passe-solide-9", "lang": lang}, format="json")

    def test_english_signup_gets_english_emails_and_links(self):
        self.assertEqual(self.register("en").status_code, 201)
        u = User.objects.get(email="en@example.com")
        self.assertEqual(u.language, "en")
        m = mail.outbox[-1]
        self.assertEqual(m.subject, "Confirm your email address")
        self.assertIn("Hello Grace Mbah", m.body)
        self.assertIn('lang="en"', m.alternatives[0][0])
        APIClient().post("/api/v1/auth/verify-email/", {"token": EmailVerificationToken.issue(u)}, format="json")
        act = mail.outbox[-1]
        self.assertEqual(act.subject, "Your PocketManager account is active")
        self.assertIn("/en/sign-in.html", act.body)
        APIClient().post("/api/v1/auth/password-reset/", {"email": u.email}, format="json")
        self.assertIn("/en/new-password.html#jeton=", mail.outbox[-1].body)

    def test_french_stays_default(self):
        self.register("fr")
        self.assertEqual(User.objects.get(email="fr@example.com").language, "fr")
        self.assertEqual(mail.outbox[-1].subject, "Confirmez votre adresse e-mail")
        self.assertEqual(APIClient().post("/api/v1/auth/register/", {"name": "X", "email": "x@example.com", "password": "Mot-de-passe-solide-9", "lang": "de"}, format="json").status_code, 400)

    def test_english_reminder(self):
        from datetime import timedelta

        from django.utils import timezone

        from notifications import reminders

        u = User.objects.create_user("r@example.com", "Mot-de-passe-solide-1", name="Grace", is_email_verified=True, language="en")
        User.objects.filter(pk=u.pk).update(last_login=timezone.now() - timedelta(days=3), date_joined=timezone.now() - timedelta(days=30))
        reminders.run()
        self.assertEqual(mail.outbox[-1].subject, "Grace, your accounts are waiting")
        self.assertIn("Untick “Reminders”", mail.outbox[-1].body)
