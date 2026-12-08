"""Lance les relances à la main (tests, ou planification sans Vercel Cron ni n8n)."""

import json

from django.core.management.base import BaseCommand

from notifications import reminders


class Command(BaseCommand):
    help = "Envoie les relances du jour. --essai : calcule sans rien envoyer."

    def add_arguments(self, parser):
        parser.add_argument("--essai", action="store_true")

    def handle(self, *args, **opts):
        self.stdout.write(json.dumps(reminders.run(dry=opts["essai"]), ensure_ascii=False, indent=2))
