from django.core import mail
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import User

from .models import Ticket


@override_settings(EMAIL_ASYNC=False)
class SupportTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user("alice@exemple.com", "Mot-de-passe-solide-1", name="Alice", is_email_verified=True)
        self.bob = User.objects.create_user("bob@exemple.com", "Mot-de-passe-solide-2", name="Bob", is_email_verified=True)
        self.boss = User.objects.create_user("boss@exemple.com", "Mot-de-passe-solide-3", name="Boss", is_email_verified=True, is_staff=True)
        self.a, self.b, self.adm = APIClient(), APIClient(), APIClient()
        self.a.force_authenticate(self.alice)
        self.b.force_authenticate(self.bob)
        self.adm.force_authenticate(self.boss)

    def ask(self, **over):
        return self.a.post("/api/v1/support/", {"topic": "money", "subject": "Solde faux", "body": "Mon solde Orange Money ne correspond pas.", **over}, format="json")

    def test_conversation_round_trip(self):
        r = self.ask()
        self.assertEqual(r.status_code, 201, r.data)
        tid = r.data["id"]
        self.assertEqual(mail.outbox[-1].to, ["boss@exemple.com"])  # l'équipe est prévenue
        self.assertIn("Mon solde Orange Money", mail.outbox[-1].body)
        inbox = self.adm.get("/api/v1/admin/support/").data
        self.assertEqual((inbox["counts"]["open"], inbox["items"][0]["email"]), (1, "alice@exemple.com"))
        self.assertIn("message au support", str(self.adm.get("/api/v1/admin/notifications/").data["items"]))
        rep = self.adm.post(f"/api/v1/admin/support/{tid}/", {"body": "Bonjour Alice, vérifiez le solde initial du portefeuille."}, format="json")
        self.assertEqual((rep.status_code, rep.data["status"]), (200, "answered"))
        self.assertEqual(mail.outbox[-1].to, ["alice@exemple.com"])
        mine = self.a.get("/api/v1/support/").data[0]
        self.assertEqual([m["fromStaff"] for m in mine["messages"]], [False, True])
        self.assertEqual(self.a.post(f"/api/v1/support/{tid}/", {"body": "Merci, c'est réglé."}, format="json").data["status"], "open")
        self.assertEqual(self.adm.post(f"/api/v1/admin/support/{tid}/", {"close": True}, format="json").data["status"], "closed")

    def test_isolation_and_validation(self):
        tid = self.ask().data["id"]
        self.assertEqual(self.b.get("/api/v1/support/").data, [])
        self.assertEqual(self.b.post(f"/api/v1/support/{tid}/", {"body": "intrusion"}, format="json").status_code, 404)
        self.assertEqual(self.a.get("/api/v1/admin/support/").status_code, 403)
        self.assertEqual(self.a.post(f"/api/v1/admin/support/{tid}/", {"body": "je me réponds"}, format="json").status_code, 403)
        self.assertEqual(self.ask(subject="a\nb").status_code, 400)
        self.assertEqual(self.ask(body="court").status_code, 400)
        for _ in range(4):
            self.ask()
        self.assertEqual(self.ask().status_code, 400)  # 5 demandes ouvertes au plus
        self.assertEqual(Ticket.objects.filter(user=self.alice).count(), 5)

    def test_reply_is_escaped_in_email(self):
        tid = self.ask().data["id"]
        self.adm.post(f"/api/v1/admin/support/{tid}/", {"body": "<script>alert(1)</script> Bonjour"}, format="json")
        self.assertIn("&lt;script&gt;", mail.outbox[-1].alternatives[0][0])
