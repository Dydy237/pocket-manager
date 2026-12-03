"""
Durées de conservation annoncées dans la page Confidentialité, appliquées pour de vrai.

À lancer chaque nuit (cron) :  python manage.py purger_donnees
"""

from datetime import timedelta

from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from accounts.models import DeviceSession, EmailVerificationToken, PasswordResetToken, SecurityEvent
from finance.models import AIMessage

# Gardez ces durées identiques à celles de frontend/src/pages/bodies/confidentialite.html
JOURNAL_JOURS = 365  # journal de sécurité (connexions, actions sensibles)
POCKET_AI_JOURS = 180  # conversations avec Pocket AI
APPAREILS_JOURS = 90  # appareils déconnectés


class Command(BaseCommand):
    help = "Efface les données arrivées au bout de leur durée de conservation."

    def handle(self, *args, **opts):
        now = timezone.now()
        done = {
            "journal de sécurité": SecurityEvent.objects.filter(at__lt=now - timedelta(days=JOURNAL_JOURS)).delete()[0],
            "messages Pocket AI": AIMessage.objects.filter(created_at__lt=now - timedelta(days=POCKET_AI_JOURS)).delete()[0],
            "appareils déconnectés": DeviceSession.objects.filter(revoked_at__lt=now - timedelta(days=APPAREILS_JOURS)).delete()[0],
            "liens de vérification expirés": EmailVerificationToken.objects.filter(expires_at__lt=now).delete()[0],
            "liens de mot de passe expirés": PasswordResetToken.objects.filter(expires_at__lt=now).delete()[0],
        }
        call_command("flushexpiredtokens", verbosity=0)  # jetons de session expirés
        for what, n in done.items():
            self.stdout.write(f"{what} : {n} supprimé(s)")
