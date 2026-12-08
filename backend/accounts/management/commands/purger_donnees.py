"""
Durées de conservation annoncées dans la page Confidentialité, appliquées pour de vrai.

Lancée chaque jour par la tâche planifiée (/api/v1/cron/reminders/), ou à la main :  python manage.py purger_donnees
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
RELANCES_JOURS = 365  # journal des relances envoyées
SUPPORT_JOURS = 730  # demandes au support closes, deux ans après le dernier message


def purge() -> dict:
    from notifications.models import ReminderLog
    from support.models import Ticket

    now = timezone.now()
    done = {
        "journal de sécurité": SecurityEvent.objects.filter(at__lt=now - timedelta(days=JOURNAL_JOURS)).delete()[0],
        "messages Pocket AI": AIMessage.objects.filter(created_at__lt=now - timedelta(days=POCKET_AI_JOURS)).delete()[0],
        "appareils déconnectés": DeviceSession.objects.filter(revoked_at__lt=now - timedelta(days=APPAREILS_JOURS)).delete()[0],
        "liens de vérification expirés": EmailVerificationToken.objects.filter(expires_at__lt=now).delete()[0],
        "liens de mot de passe expirés": PasswordResetToken.objects.filter(expires_at__lt=now).delete()[0],
        "journal des relances": ReminderLog.objects.filter(sent_at__lt=now - timedelta(days=RELANCES_JOURS)).delete()[0],
        "demandes au support closes": Ticket.objects.filter(status=Ticket.Status.CLOSED, updated_at__lt=now - timedelta(days=SUPPORT_JOURS)).delete()[0],
    }
    call_command("flushexpiredtokens", verbosity=0)  # jetons de session expirés
    return done


class Command(BaseCommand):
    help = "Efface les données arrivées au bout de leur durée de conservation."

    def handle(self, *args, **opts):
        for what, n in purge().items():
            self.stdout.write(f"{what} : {n} supprimé(s)")
