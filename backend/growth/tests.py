from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import EmailVerificationToken, Referral, SecurityEvent, User
from finance.models import Transaction
from accounts.referrals import DAILY_CAP

from .models import DailyVisit

UA = {"HTTP_USER_AGENT": "Mozilla/5.0 (Linux; Android 14) Chrome/131"}


class TrackTests(TestCase):
    def setUp(self):
        cache.clear()

    def hit(self, p="/", s="", **extra):
        return APIClient().post("/api/v1/t/", {"p": p, "s": s}, format="json", **{**UA, **extra})

    def test_counts_views_and_distinct_visitors_without_personal_data(self):
        self.hit(REMOTE_ADDR="10.0.0.1")
        self.hit(REMOTE_ADDR="10.0.0.1")
        self.hit(REMOTE_ADDR="10.0.0.2", s="Facebook.com")
        rows = {(r.source, r.views, r.visitors) for r in DailyVisit.objects.all()}
        self.assertEqual(rows, {("", 2, 1), ("facebook.com", 1, 1)})
        fields = {f.name for f in DailyVisit._meta.get_fields()}
        self.assertFalse(fields & {"ip", "user", "user_agent", "fingerprint"})

    def test_ignores_bots_unknown_pages_and_do_not_track(self):
        self.hit(HTTP_USER_AGENT="WhatsApp/2.23 A")
        self.hit(p="/app.html")
        self.hit(p="/../admin")
        self.hit(HTTP_DNT="1")
        self.hit(HTTP_SEC_GPC="1")
        self.hit(s="<script>")
        self.assertEqual(list(DailyVisit.objects.values_list("source", "views")), [("", 1)])


@override_settings(EMAIL_ASYNC=False)
class GrowthAndFraudTests(TestCase):
    def setUp(self):
        cache.clear()
        self.boss = User.objects.create_user("boss@exemple.com", "Mot-de-passe-solide-3", name="Boss", is_email_verified=True, is_staff=True)
        self.alice = User.objects.create_user("alice@exemple.com", "Mot-de-passe-solide-1", name="Alice", is_email_verified=True)
        self.adm, self.a = APIClient(), APIClient()
        self.adm.force_authenticate(self.boss)
        self.a.force_authenticate(self.alice)
        self.code = self.a.get("/api/v1/state/").data["referral"]["code"]

    def signup(self, email, ip="10.9.9.9"):
        APIClient().post("/api/v1/auth/register/", {"name": "Filleul Test", "email": email, "password": "Mot-de-passe-solide-9", "ref": self.code}, format="json", REMOTE_ADDR=ip)
        u = User.objects.get(email=email)
        APIClient().post("/api/v1/auth/verify-email/", {"token": EmailVerificationToken.issue(u)}, format="json")
        return Referral.objects.filter(referee=u).first()

    def test_disposable_email_gives_no_bonus(self):
        self.assertIsNone(self.signup("x@yopmail.com"))

    def test_same_network_is_held_for_review_then_decided(self):
        SecurityEvent.objects.create(kind=SecurityEvent.Kind.LOGIN_OK, user=self.alice, ip="10.1.1.1")
        ref = self.signup("cousin@exemple.com", ip="10.1.1.1")
        self.assertEqual(ref.status, "flagged")
        self.assertEqual(self.a.get("/api/v1/state/").data["referral"]["total"], 0)
        data = self.adm.get("/api/v1/admin/referrals/").data
        self.assertEqual(data["flagged"][0]["referee"], "cousin@exemple.com")
        self.assertIn("parrainage", str(self.adm.get("/api/v1/admin/notifications/").data["items"]))
        self.assertEqual(self.a.post(f"/api/v1/admin/referrals/{ref.id}/", {"approve": True}, format="json").status_code, 403)
        self.assertEqual(self.adm.post(f"/api/v1/admin/referrals/{ref.id}/", {"approve": True}, format="json").data["status"], "earned")
        self.assertEqual(self.a.get("/api/v1/state/").data["referral"]["total"], 350)

    def test_daily_cap_holds_the_rest(self):
        refs = [self.signup(f"f{i}@exemple.com", ip=f"10.2.0.{i}") for i in range(DAILY_CAP + 2)]
        self.assertEqual([r.status for r in refs].count("earned"), DAILY_CAP)
        self.assertEqual([r.status for r in refs].count("flagged"), 2)
        last = refs[-1]
        self.adm.post(f"/api/v1/admin/referrals/{last.id}/", {"approve": False}, format="json")
        last.refresh_from_db()
        self.assertEqual((last.status, last.bonus), ("cancelled", 0))

    def test_growth_dashboard(self):
        APIClient().post("/api/v1/t/", {"p": "/"}, format="json", **UA)
        self.signup("nouveau@exemple.com")
        g = self.adm.get("/api/v1/admin/growth/").data
        self.assertEqual(g["kpi"]["visitors"], 1)
        self.assertGreaterEqual(g["kpi"]["signups"], 1)
        self.assertEqual([f["step"] for f in g["funnel"]][:2], ["Visiteurs (toutes pages)", "Inscriptions"])
        self.assertEqual(len(g["daily"]), 30)
        self.assertEqual(self.a.get("/api/v1/admin/growth/").status_code, 403)


class ExportTests(TestCase):
    def test_csv_export_for_excel(self):
        import csv
        import io

        from finance.models import Category, Wallet

        boss = User.objects.create_user("boss@exemple.com", "Mot-de-passe-solide-3", name="Boss", is_email_verified=True, is_staff=True)
        u = User.objects.create_user("u@exemple.com", "Mot-de-passe-solide-1", name="U", is_email_verified=True)
        w = Wallet.objects.create(user=u, name="Cash", type="cash", initial_balance=1000)
        from django.utils import timezone

        Transaction.objects.create(user=u, kind="expense", amount=100, category=Category.objects.filter(user__isnull=True, kind="expense").first(), wallet=w, occurred_at=timezone.now())
        APIClient().post("/api/v1/t/", {"p": "/", "s": "facebook.com"}, format="json", **UA)
        adm = APIClient()
        adm.force_authenticate(boss)
        r = adm.get("/api/v1/admin/growth/export/?jours=30")
        self.assertEqual(r.status_code, 200)
        self.assertIn("attachment", r["Content-Disposition"])
        text = r.content.decode("utf-8")
        self.assertTrue(text.startswith("﻿"))
        rows = list(csv.reader(io.StringIO(text.lstrip("﻿")), delimiter=";"))
        self.assertEqual(rows[0][:4], ["Date", "Visiteurs", "Pages vues", "Inscriptions"])
        self.assertEqual(len(rows), 31)
        today = rows[-1]
        self.assertEqual((today[1], today[3], today[5], today[7]), ("1", "1", "1", "1"))  # visiteur, inscription, activation, opération
        src = list(csv.reader(io.StringIO(adm.get("/api/v1/admin/growth/export/?type=sources").content.decode().lstrip("﻿")), delimiter=";"))
        self.assertEqual(src[1][1:3], ["facebook.com", "1"])
        self.assertEqual(APIClient().get("/api/v1/admin/growth/export/").status_code, 401)

    def setUp(self):
        cache.clear()
