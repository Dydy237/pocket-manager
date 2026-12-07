"""Commande creer_admin."""

from io import StringIO
from unittest import mock

from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings

from accounts.models import User

FAST = ["django.contrib.auth.hashers.MD5PasswordHasher"]
CMD = "accounts.management.commands.creer_admin"


@override_settings(PASSWORD_HASHERS=FAST)
class CreerAdminTests(TestCase):
    def run_cmd(self, *, inputs=(), passwords=(), **opts):
        out = StringIO()
        with mock.patch(f"{CMD}.input", side_effect=list(inputs)), mock.patch(f"{CMD}.getpass", side_effect=list(passwords)):
            call_command("creer_admin", stdout=out, stderr=StringIO(), **opts)
        return out.getvalue()

    def test_creates_verified_staff_account(self):
        self.run_cmd(email="Admin@Exemple.com", nom="Awa", passwords=["Solide-Mot2passe!", "Solide-Mot2passe!"])
        u = User.objects.get(email="admin@exemple.com")
        self.assertTrue(u.is_staff and u.is_superuser and u.is_email_verified and u.is_active)
        self.assertTrue(u.check_password("Solide-Mot2passe!"))

    def test_weak_or_mismatched_password_is_refused(self):
        with self.assertRaises(CommandError):
            self.run_cmd(email="a@exemple.com", nom="Awa", passwords=["123", "123", "Solide-Mot2passe!", "autre", "motdepasse", "motdepasse"])
        self.assertFalse(User.objects.filter(email="a@exemple.com").exists())

    def test_promotes_existing_account_after_confirmation(self):
        User.objects.create_user(email="b@exemple.com", password="Solide-Mot2passe!", name="Bob")
        self.run_cmd(email="b@exemple.com", inputs=["o"])
        u = User.objects.get(email="b@exemple.com")
        self.assertTrue(u.is_staff and u.is_email_verified)
        self.assertTrue(u.check_password("Solide-Mot2passe!"))  # mot de passe inchangé

    def test_promotion_can_be_cancelled(self):
        User.objects.create_user(email="c@exemple.com", password="Solide-Mot2passe!", name="Cy")
        with self.assertRaises(CommandError):
            self.run_cmd(email="c@exemple.com", inputs=["n"])
        self.assertFalse(User.objects.get(email="c@exemple.com").is_staff)
