import base64
import json
import os
from datetime import timedelta
from unittest import mock

import http_ece
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from django.core import mail
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import PlatformConfig, User
from finance.models import SavingsGoal, Transaction, Wallet

from . import reminders, webpush
from .models import PushSubscription, ReminderLog


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


_server = ec.generate_private_key(ec.SECP256R1())
VAPID = {
    "VAPID_PRIVATE_KEY": b64(_server.private_numbers().private_value.to_bytes(32, "big")),
    "VAPID_PUBLIC_KEY": b64(_server.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)),
    "CRON_SECRET": "secret-de-test-assez-long",
    "EMAIL_ASYNC": False,
}
FCM = "https://fcm.googleapis.com/fcm/send/abc"


def device():
    """Un faux navigateur : sa clé privée permet de vérifier qu'on sait le déchiffrer."""
    key = ec.generate_private_key(ec.SECP256R1())
    auth = os.urandom(16)
    pub = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return key, auth, {"p256dh": b64(pub), "auth": b64(auth)}


@override_settings(**VAPID)
class WebPushTests(TestCase):
    def setUp(self):
        self.u = User.objects.create_user("a@exemple.com", "Mot-de-passe-solide-1", name="Awa Ngo", is_email_verified=True)
        self.c = APIClient()
        self.c.force_authenticate(self.u)

    def test_payload_is_encrypted_for_the_device_and_signed(self):
        key, auth, keys = device()
        sub = PushSubscription.objects.create(user=self.u, endpoint=FCM, **keys)
        endpoint, body, headers = webpush.prepare(sub, "Titre", "Texte", "/app.html#/", "t")
        self.assertEqual(endpoint, FCM)
        self.assertNotIn(b"Titre", body)
        plain = json.loads(http_ece.decrypt(body, private_key=key, auth_secret=auth, version="aes128gcm"))
        self.assertEqual((plain["title"], plain["url"]), ("Titre", "/app.html#/"))
        token = headers["Authorization"].split("t=")[1].split(",")[0]
        claims = jwt.decode(token, _server.public_key(), algorithms=["ES256"], audience="https://fcm.googleapis.com")
        self.assertTrue(claims["sub"].startswith("mailto:"))

    def test_only_known_push_services(self):
        self.assertTrue(webpush.endpoint_allowed("https://web.push.apple.com/x"))
        self.assertTrue(webpush.endpoint_allowed("https://wns2-par02p.notify.windows.com/w/?token=x"))
        for bad in ["http://fcm.googleapis.com/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://169.254.169.254/"]:
            self.assertFalse(webpush.endpoint_allowed(bad), bad)

    def test_subscribe_api(self):
        _, _, keys = device()
        self.assertEqual(self.c.get("/api/v1/push/").data["publicKey"], VAPID["VAPID_PUBLIC_KEY"])
        self.assertEqual(self.c.post("/api/v1/push/", {"endpoint": "https://evil.com/x", "keys": keys}, format="json").status_code, 400)
        self.assertEqual(self.c.post("/api/v1/push/", {"endpoint": FCM, "keys": {"p256dh": "<x>", "auth": "y"}}, format="json").status_code, 400)
        self.assertEqual(self.c.post("/api/v1/push/", {"endpoint": FCM, "keys": keys}, format="json").status_code, 201)
        self.assertEqual(self.c.post("/api/v1/push/", {"endpoint": FCM, "keys": keys}, format="json").status_code, 201)
        self.assertEqual(PushSubscription.objects.count(), 1)
        self.c.delete("/api/v1/push/", {"endpoint": FCM}, format="json")
        self.assertEqual(PushSubscription.objects.count(), 0)

    def test_expired_subscription_is_removed(self):
        _, _, keys = device()
        PushSubscription.objects.create(user=self.u, endpoint=FCM, **keys)
        with mock.patch.object(webpush, "post", return_value=410):
            self.assertEqual(webpush.notify(self.u, "a", "b"), 0)
        self.assertFalse(PushSubscription.objects.exists())

    @override_settings(VAPID_PRIVATE_KEY="", VAPID_PUBLIC_KEY="")
    def test_disabled_without_keys(self):
        _, _, keys = device()
        self.assertEqual(self.c.post("/api/v1/push/", {"endpoint": FCM, "keys": keys}, format="json").status_code, 503)


@override_settings(**VAPID)
class ReminderTests(TestCase):
    def setUp(self):
        self.now = timezone.now()
        self.u = self.user("awa@exemple.com", days_away=3)

    def user(self, email, days_away, push=True, **kw):
        u = User.objects.create_user(email, "Mot-de-passe-solide-1", name="Awa Ngo", is_email_verified=True, **kw)
        User.objects.filter(pk=u.pk).update(last_login=self.now - timedelta(days=days_away), date_joined=self.now - timedelta(days=60))
        if push:
            PushSubscription.objects.create(user=u, endpoint=f"{FCM}/{email}", **device()[2])
        return User.objects.get(pk=u.pk)

    def run_at(self, days_later=0, **kw):
        with mock.patch.object(webpush, "post", return_value=201):
            return reminders.run(now=self.now + timedelta(days=days_later), **kw)

    def test_inactive_escalation_cap_and_stop(self):
        r = self.run_at()
        self.assertEqual((r["push"], r["byKind"]), (1, {"inactive": 1}))
        self.assertEqual(self.run_at()["planned"], 0)  # deux fois le même jour : rien
        self.assertEqual(self.run_at(1)["planned"], 0)  # 4 jours d'absence pas encore atteints au palier 2
        sent = [self.run_at(d)["push"] for d in (2, 5, 12, 28, 40, 60)]
        self.assertEqual(sent, [1, 1, 1, 1, 0, 0])  # paliers 4, 7(8), 14(15), 30(31), puis silence
        self.assertEqual(ReminderLog.objects.filter(user=self.u).count(), 5)

    def test_return_resets_the_ladder(self):
        self.run_at()
        User.objects.filter(pk=self.u.pk).update(last_login=self.now + timedelta(days=1))
        Transaction.objects.none()
        r = self.run_at(4)  # revenu, puis 3 jours sans visite
        self.assertEqual(r["byKind"], {"inactive": 1})

    def test_no_entry_and_savings(self):
        User.objects.filter(pk=self.u.pk).update(last_login=self.now)
        self.assertEqual(self.run_at()["byKind"], {"no_entry": 1})
        w = Wallet.objects.create(user=self.u, name="Cash", type="cash")
        from finance.models import Category

        cat = Category.objects.create(name="Divers", kind="expense", user=self.u)
        Transaction.objects.create(user=self.u, kind="expense", amount=100, category=cat, wallet=w, occurred_at=self.now)
        Transaction.objects.filter(user=self.u).update(created_at=self.now + timedelta(days=2))
        User.objects.filter(pk=self.u.pk).update(last_login=self.now + timedelta(days=2))
        g = SavingsGoal.objects.create(user=self.u, title="Rentrée scolaire", target=50000)
        SavingsGoal.objects.filter(pk=g.pk).update(created_at=self.now - timedelta(days=10))
        with mock.patch.object(webpush, "send_many", wraps=webpush.send_many) as spy, mock.patch.object(webpush, "post", return_value=201):
            r = reminders.run(now=self.now + timedelta(days=2, hours=1))
        self.assertEqual(r["byKind"], {"savings": 1})
        self.assertIn("Rentrée scolaire", spy.call_args[0][0][0][1])

    def test_email_fallback_only_for_absence(self):
        nopush = self.user("bob@exemple.com", days_away=5, push=False)
        r = self.run_at()
        self.assertEqual((r["push"], r["email"]), (1, 1))
        self.assertEqual(mail.outbox[-1].to, [nopush.email])
        self.assertIn("Décochez « Rappels »", mail.outbox[-1].body)
        busy = self.user("carl@exemple.com", days_away=0, push=False)
        r = self.run_at(3)
        self.assertNotIn(busy.email, [m.to[0] for m in mail.outbox if "Rien noté" in m.subject])

    def test_opt_out_unverified_suspended_and_maintenance(self):
        self.user("off@exemple.com", days_away=5, remind_entry=False)
        self.user("unv@exemple.com", days_away=5).__class__.objects.filter(email="unv@exemple.com").update(is_email_verified=False)
        User.objects.filter(email="awa@exemple.com").update(is_active=False)
        self.assertEqual(self.run_at()["planned"], 0)
        User.objects.filter(email="awa@exemple.com").update(is_active=True)
        PlatformConfig.objects.update_or_create(pk=1, defaults={"maintenance": True})
        self.assertEqual(self.run_at()["skipped"], "maintenance")

    def test_cron_endpoint_requires_secret(self):
        c = APIClient()
        self.assertEqual(c.get("/api/v1/cron/reminders/").status_code, 404)
        self.assertEqual(c.get("/api/v1/cron/reminders/", HTTP_AUTHORIZATION="Bearer faux").status_code, 404)
        r = c.get("/api/v1/cron/reminders/?dry=1", HTTP_AUTHORIZATION=f"Bearer {VAPID['CRON_SECRET']}")
        self.assertEqual((r.status_code, r.data["dry"], r.data["planned"]), (200, True, 1))
        self.assertFalse(ReminderLog.objects.exists())
        with override_settings(CRON_SECRET=""):
            self.assertEqual(c.get("/api/v1/cron/reminders/", HTTP_AUTHORIZATION="Bearer ").status_code, 404)

    def test_admin_alerts_and_signup_lock(self):
        boss = User.objects.create_user("boss@exemple.com", "Mot-de-passe-solide-3", name="Boss", is_email_verified=True, is_staff=True)
        adm = APIClient()
        adm.force_authenticate(boss)
        self.run_at()
        cfg = {"thresholds": [75, 90, 100], "aiDailyQuota": 20, "registrationOpen": True, "maintenance": True}
        self.assertFalse(adm.put("/api/v1/admin/config/", cfg, format="json").data["registrationOpen"])
        off = adm.put("/api/v1/admin/config/", {**cfg, "maintenance": False, "registrationOpen": False}, format="json").data
        self.assertFalse(off["registrationOpen"])  # toujours fermées après la maintenance
        reg = APIClient().post("/api/v1/auth/register/", {"name": "N", "email": "n@exemple.com", "password": "Mot-de-passe-solide-9"}, format="json")
        self.assertEqual(reg.status_code, 403)
        data = adm.get("/api/v1/admin/notifications/").data
        self.assertIn("Inscriptions fermées", [i["title"] for i in data["items"]])
        self.assertEqual(data["reminders"]["sent"]["inactive"]["push"], 1)
        self.assertTrue(adm.put("/api/v1/admin/config/", {**cfg, "maintenance": False, "registrationOpen": True}, format="json").data["registrationOpen"])
