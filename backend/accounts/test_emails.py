"""Envoi réel des e-mails : arrière-plan, nouvelle tentative, en-têtes de délivrabilité."""

from unittest import mock

from django.core import mail
from django.test import SimpleTestCase, override_settings

from accounts import emails


class FakeUser:
    name = "Awa"
    email = "awa@example.com"


LOCMEM = "django.core.mail.backends.locmem.EmailBackend"


@override_settings(EMAIL_BACKEND=LOCMEM, DEFAULT_FROM_EMAIL="PocketManager <no-reply@pocketmanager.shop>", EMAIL_REPLY_TO="")
class EmailDeliveryTests(SimpleTestCase):
    def setUp(self):
        mail.outbox = []

    @override_settings(EMAIL_ASYNC=True)
    def test_async_send_returns_immediately_then_delivers(self):
        future = emails.send_reset(FakeUser(), "jeton-abc")
        self.assertTrue(future.result(timeout=5))
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("#jeton=jeton-abc", mail.outbox[0].body)

    @override_settings(EMAIL_ASYNC=False)
    def test_headers_help_deliverability(self):
        emails.send_verification(FakeUser(), "x")
        msg = mail.outbox[0]
        self.assertTrue(msg.extra_headers["Message-ID"].endswith("@pocketmanager.shop>"))
        self.assertEqual(msg.extra_headers["Auto-Submitted"], "auto-generated")
        self.assertEqual(msg.reply_to, [])
        self.assertTrue(msg.alternatives, "version HTML attendue")

    @override_settings(EMAIL_ASYNC=False, EMAIL_REPLY_TO="support@pocketmanager.shop")
    def test_reply_to_points_to_support(self):
        emails.send_activated(FakeUser())
        self.assertEqual(mail.outbox[0].reply_to, ["support@pocketmanager.shop"])

    @override_settings(EMAIL_ASYNC=False)
    def test_transient_smtp_failure_is_retried_once(self):
        real_send = mail.EmailMultiAlternatives.send
        calls = []

        def flaky(msg, *a, **kw):
            calls.append(1)
            if len(calls) == 1:
                raise ConnectionError("SMTP indisponible")
            return real_send(msg, *a, **kw)

        with mock.patch.object(mail.EmailMultiAlternatives, "send", flaky), mock.patch.object(emails, "RETRY_DELAY", 0):
            self.assertTrue(emails.send_reset(FakeUser(), "t"))
        self.assertEqual(len(calls), 2)
        self.assertEqual(len(mail.outbox), 1)

    @override_settings(EMAIL_ASYNC=False)
    def test_permanent_failure_is_logged_not_raised(self):
        with mock.patch.object(mail.EmailMultiAlternatives, "send", side_effect=ConnectionError("down")), \
                mock.patch.object(emails, "RETRY_DELAY", 0), self.assertLogs("pocketmanager.security", "ERROR"):
            self.assertFalse(emails.send_reset(FakeUser(), "t"))


@override_settings(EMAIL_BACKEND=LOCMEM, EMAIL_ASYNC=False, AUTH_MIN_RESPONSE_SECONDS=0.4)
class FixedDurationTests(SimpleTestCase):
    def test_reply_never_faster_than_minimum(self):
        import time

        from accounts.views import fixed_duration

        class View:
            @fixed_duration
            def post(self, request):
                return "ok"

        start = time.monotonic()
        self.assertEqual(View().post(None), "ok")
        self.assertGreaterEqual(time.monotonic() - start, 0.4)

    def test_sensitive_views_are_padded(self):
        from accounts import views

        for view in (views.RegisterView, views.ResendVerificationView, views.PasswordResetRequestView):
            self.assertTrue(hasattr(view.post, "__wrapped__"), view.__name__)
