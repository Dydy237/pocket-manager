import io

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient

from . import kyc
from .models import EmailVerificationToken, Kyc, KycDocument, PlatformConfig, Referral, SecurityEvent, User


def photo(name, color=(200, 30, 30), fmt="JPEG"):
    buf = io.BytesIO()
    img = Image.new("RGB", (2400, 1500), color)
    exif = Image.Exif()
    exif[0x8825] = {2: (4.0, 3.0, 0.0)}  # bloc GPS : doit disparaître
    img.save(buf, fmt, exif=exif) if fmt == "JPEG" else img.save(buf, fmt)
    return SimpleUploadedFile(name, buf.getvalue(), content_type=f"image/{fmt.lower()}")


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@override_settings(EMAIL_ASYNC=False)
class KycTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user("alice@exemple.com", "Mot-de-passe-solide-1", name="Alice Mballa", is_email_verified=True)
        self.boss = User.objects.create_user("admin@exemple.com", "Mot-de-passe-solide-3", name="Admin", is_email_verified=True, is_staff=True)
        self.a, self.adm = client_for(self.alice), client_for(self.boss)

    def submit(self, client=None, **over):
        data = {"city": "Douala", "phone": "+237 6 90 00 00 00", "phone_2": "", "id_front": photo("r.jpg"), "id_back": photo("v.jpg"), "selfie": photo("s.png", fmt="PNG")}
        data.update(over)
        return (client or self.a).post("/api/v1/auth/kyc/", data, format="multipart")

    def test_submit_encrypts_and_strips_metadata(self):
        self.assertEqual(self.a.get("/api/v1/auth/kyc/").data["status"], "none")
        r = self.submit()
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual((r.data["status"], r.data["phone"]), ("pending", "+237690000000"))
        docs = KycDocument.objects.filter(kyc__user=self.alice)
        self.assertEqual(docs.count(), 3)
        blob = bytes(docs.get(kind="id_front").data)
        self.assertNotIn(b"JFIF", blob)  # chiffré : plus rien d'un JPEG en base
        plain = kyc.decrypt(blob)
        img = Image.open(io.BytesIO(plain))
        self.assertLessEqual(max(img.size), 1600)
        self.assertNotIn(0x8825, img.getexif())

    def test_missing_or_bad_inputs(self):
        self.assertEqual(self.submit(selfie="").status_code, 400)
        self.assertEqual(self.submit(phone="12").status_code, 400)
        self.assertEqual(self.submit(city="").status_code, 400)
        bad = SimpleUploadedFile("x.jpg", b"<svg onload=alert(1)>", content_type="image/jpeg")
        self.assertEqual(self.submit(id_back=bad).status_code, 400)
        self.assertFalse(Kyc.objects.exists())

    def test_cannot_resubmit_while_pending(self):
        self.submit()
        self.assertEqual(self.submit().status_code, 409)

    def test_admin_review_flow_and_audit(self):
        self.submit()
        k = Kyc.objects.get(user=self.alice)
        lst = self.adm.get("/api/v1/admin/kyc/?statut=pending").data
        self.assertEqual((lst["counts"]["pending"], lst["items"][0]["email"]), (1, "alice@exemple.com"))
        img = self.adm.get(f"/api/v1/admin/kyc/{k.id}/doc/selfie/")
        self.assertEqual((img.status_code, img["Content-Type"], img["Cache-Control"]), (200, "image/jpeg", "no-store"))
        self.assertTrue(SecurityEvent.objects.filter(detail__contains="Pièce KYC consultée").exists())
        # refus sans raison : non ; avec raison : oui, et l'utilisateur la voit
        self.assertEqual(self.adm.post(f"/api/v1/admin/kyc/{k.id}/decision/", {"approve": False}, format="json").status_code, 400)
        r = self.adm.post(f"/api/v1/admin/kyc/{k.id}/decision/", {"approve": False, "reason": "Photo de la CNI floue."}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.a.get("/api/v1/auth/kyc/").data["reason"], "Photo de la CNI floue.")
        self.assertIn("Photo de la CNI floue.", mail.outbox[-1].body)
        # nouveau dossier, puis validation
        self.assertEqual(self.submit().status_code, 201)
        self.adm.post(f"/api/v1/admin/kyc/{k.id}/decision/", {"approve": True}, format="json")
        self.assertTrue(kyc.is_verified(self.alice))
        self.assertEqual(self.submit().status_code, 409)
        self.assertEqual(self.a.get("/api/v1/state/").data["kyc"]["status"], "approved")

    def test_users_cannot_reach_admin_kyc(self):
        self.submit()
        k = Kyc.objects.get(user=self.alice)
        self.assertEqual(self.a.get("/api/v1/admin/kyc/").status_code, 403)
        self.assertEqual(self.a.get(f"/api/v1/admin/kyc/{k.id}/doc/id_front/").status_code, 403)
        self.assertEqual(self.a.post(f"/api/v1/admin/kyc/{k.id}/decision/", {"approve": True}, format="json").status_code, 403)

    def test_admin_reset_and_message(self):
        r = self.adm.post(f"/api/v1/admin/users/{self.alice.id}/password-reset/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("nouveau-mot-de-passe.html#jeton=", mail.outbox[-1].body)
        self.assertEqual(self.a.get("/api/v1/state/").status_code, 200)  # force_authenticate ignore les jetons
        self.assertEqual(self.adm.post(f"/api/v1/admin/users/{self.boss.id}/password-reset/").status_code, 400)
        m = self.adm.post(f"/api/v1/admin/users/{self.alice.id}/message/", {"subject": "Bienvenue", "body": "Bonjour <b>Alice</b>, merci !"}, format="json")
        self.assertEqual(m.status_code, 200)
        html = mail.outbox[-1].alternatives[0][0]
        self.assertIn("&lt;b&gt;Alice&lt;/b&gt;", html)
        self.assertEqual(self.adm.post(f"/api/v1/admin/users/{self.alice.id}/message/", {"subject": "a\nb", "body": "bonjour"}, format="json").status_code, 400)
        self.assertEqual(self.a.post(f"/api/v1/admin/users/{self.boss.id}/message/", {"subject": "Salut", "body": "bonjour"}, format="json").status_code, 403)


@override_settings(EMAIL_ASYNC=False)
class ReferralTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user("alice@exemple.com", "Mot-de-passe-solide-1", name="Alice", is_email_verified=True)
        self.a = client_for(self.alice)

    def register(self, email, ref):
        return APIClient().post("/api/v1/auth/register/", {"name": "Filleul Test", "email": email, "password": "Mot-de-passe-solide-9", "ref": ref}, format="json")

    def verify(self, email):
        raw = EmailVerificationToken.issue(User.objects.get(email=email))
        return APIClient().post("/api/v1/auth/verify-email/", {"token": raw}, format="json")

    def test_bonus_earned_when_referee_confirms_email(self):
        ref = self.a.get("/api/v1/state/").data["referral"]
        self.assertEqual((ref["bonus"], ref["total"]), (350, 0))
        self.assertIn(f"parrain={ref['code']}", ref["link"])
        self.assertEqual(self.register("f@exemple.com", ref["code"].lower()).status_code, 201)
        r = self.a.get("/api/v1/state/").data["referral"]
        self.assertEqual((r["invited"], r["pending"], r["total"]), (1, 1, 0))
        self.verify("f@exemple.com")
        self.verify("f@exemple.com")  # deuxième clic : pas de double bonus
        r = self.a.get("/api/v1/state/").data["referral"]
        self.assertEqual((r["confirmed"], r["total"]), (1, 350))
        PlatformConfig.objects.filter(pk=1).update(referral_bonus=500)
        self.assertEqual(self.a.get("/api/v1/state/").data["referral"]["total"], 350)  # montant figé

    def test_unknown_code_and_existing_email_ignored(self):
        self.assertEqual(self.register("g@exemple.com", "ZZZZZZZZ").status_code, 201)
        self.assertEqual(self.register("<script>", "x").status_code, 400)
        code = self.a.get("/api/v1/state/").data["referral"]["code"]
        self.register("alice@exemple.com", code)  # adresse déjà inscrite : aucun parrainage
        self.assertFalse(Referral.objects.exists())

    def test_code_is_stable_and_unique(self):
        c1 = self.a.get("/api/v1/state/").data["referral"]["code"]
        c2 = self.a.get("/api/v1/state/").data["referral"]["code"]
        self.assertEqual(c1, c2)
        bob = User.objects.create_user("bob@exemple.com", "Mot-de-passe-solide-2", name="Bob", is_email_verified=True)
        self.assertNotEqual(client_for(bob).get("/api/v1/state/").data["referral"]["code"], c1)
