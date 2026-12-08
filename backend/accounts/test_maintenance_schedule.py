from datetime import timedelta
from unittest import mock

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import PlatformConfig, SecurityEvent, User

CFG = {"thresholds": [75, 90, 100], "aiDailyQuota": 20, "registrationOpen": True, "maintenance": True, "maintenanceMessage": "Tout sera prêt d’ici 18 h."}


class ScheduledMaintenanceTests(TestCase):
    def setUp(self):
        self.boss = User.objects.create_user("boss@exemple.com", "Mot-de-passe-solide-3", name="Boss", is_email_verified=True, is_staff=True)
        self.alice = User.objects.create_user("alice@exemple.com", "Mot-de-passe-solide-1", name="Alice", is_email_verified=True)
        self.adm, self.a = APIClient(), APIClient()
        self.adm.force_authenticate(self.boss)
        self.a.force_authenticate(self.alice)

    def test_site_reopens_by_itself_at_the_planned_time(self):
        until = timezone.now() + timedelta(hours=3)
        r = self.adm.put("/api/v1/admin/config/", {**CFG, "maintenanceUntil": until.isoformat(), "reopenRegistration": True}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertFalse(r.data["registrationOpen"])
        self.assertEqual(self.a.get("/api/v1/state/").status_code, 503)
        st = APIClient().get("/api/v1/status/").data
        self.assertEqual((st["maintenance"], st["until"] is not None), (True, True))
        self.assertIn("Reprise du service", st["resume"])
        login = APIClient().post("/api/v1/auth/login/", {"email": "alice@exemple.com", "password": "Mot-de-passe-solide-1"}, format="json")
        self.assertEqual(login.status_code, 503)
        local = timezone.localtime(until)
        self.assertIn(f"{local.hour} h {local.minute:02d}", login.data["detail"])  # heure de Douala dans le refus
        later = until + timedelta(seconds=1)
        with mock.patch("django.utils.timezone.now", return_value=later):
            self.assertEqual(self.a.get("/api/v1/state/").status_code, 200)  # première visite après l'heure : le site est rouvert
            st = APIClient().get("/api/v1/status/").data
            self.assertEqual((st["maintenance"], st["registrationOpen"], st["until"]), (False, True, None))
            reg = APIClient().post("/api/v1/auth/register/", {"name": "N", "email": "n@exemple.com", "password": "Mot-de-passe-solide-9"}, format="json")
            self.assertEqual(reg.status_code, 201)
        self.assertEqual(SecurityEvent.objects.filter(detail__startswith="Fin programmée").count(), 1)

    def test_can_keep_signups_closed(self):
        until = timezone.now() + timedelta(hours=1)
        self.adm.put("/api/v1/admin/config/", {**CFG, "maintenanceUntil": until.isoformat(), "reopenRegistration": False}, format="json")
        with mock.patch("django.utils.timezone.now", return_value=until + timedelta(minutes=1)):
            c = PlatformConfig.get()
        self.assertEqual((c.maintenance, c.registration_open), (False, False))

    def test_invalid_end_times(self):
        past = (timezone.now() - timedelta(minutes=1)).isoformat()
        far = (timezone.now() + timedelta(days=40)).isoformat()
        for bad in [past, far, "demain 18h", timezone.now().replace(tzinfo=None).isoformat()]:
            self.assertEqual(self.adm.put("/api/v1/admin/config/", {**CFG, "maintenanceUntil": bad}, format="json").status_code, 400, bad)
        off = self.adm.put("/api/v1/admin/config/", {**CFG, "maintenance": False, "maintenanceUntil": (timezone.now() + timedelta(hours=1)).isoformat()}, format="json").data
        self.assertIsNone(off["maintenanceUntil"])  # sans maintenance, pas de fin programmée
