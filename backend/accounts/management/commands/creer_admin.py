"""
Crée un compte administrateur, ou donne les droits d'administration à un compte existant.

    python manage.py creer_admin

Le mot de passe est demandé au clavier, sans s'afficher : il ne passe jamais dans la ligne
de commande ni dans l'historique du terminal. Il doit respecter les mêmes règles que sur le site.
Pour la production, voir docs/admin.md (connexion à la base Neon depuis ce PC).
"""

from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction
from django.utils import timezone

from accounts.models import User, normalize_email
from accounts.tokens import end_all_sessions


class Command(BaseCommand):
    help = "Crée un administrateur de la plateforme (ou promeut un compte existant)."

    def add_arguments(self, parser):
        parser.add_argument("--email", help="Adresse e-mail de l'administrateur (demandée si absente).")
        parser.add_argument("--nom", help="Nom affiché (demandé si absent, pour un nouveau compte).")

    def handle(self, *args, **opts):
        base = connection.settings_dict
        self.stdout.write(f"Base de données : {base['HOST'] or 'locale'} / {base['NAME']}")

        email = normalize_email((opts["email"] or input("Adresse e-mail : ")).strip())
        if "@" not in email:
            raise CommandError("Adresse e-mail invalide.")

        existing = User.objects.filter(email=email).first()
        if existing:
            self._promote(existing)
            return

        name = (opts["nom"] or input("Nom affiché : ")).strip()
        if not name:
            raise CommandError("Le nom est obligatoire.")
        password = self._ask_password(User(email=email, name=name))
        with transaction.atomic():
            User.objects.create_superuser(email=email, password=password, name=name)
        self.stdout.write(self.style.SUCCESS(f"Administrateur créé : {email}. Connectez-vous sur le site, puis ouvrez l'espace Admin."))

    def _promote(self, user):
        if user.is_staff and user.is_email_verified and user.is_active:
            self.stdout.write(self.style.WARNING(f"{user.email} est déjà administrateur : rien à faire."))
            return
        answer = input(f"Le compte {user.email} existe déjà. Lui donner les droits d'administration ? [o/N] ")
        if answer.strip().lower() not in {"o", "oui", "y", "yes"}:
            raise CommandError("Annulé : aucun changement.")
        with transaction.atomic():
            user.is_staff = True
            user.is_superuser = True
            user.is_active = True
            if not user.is_email_verified:
                user.is_email_verified = True
                user.email_verified_at = timezone.now()
            user.save()
            end_all_sessions(user)  # les sessions ouvertes repartent avec les nouveaux droits
        self.stdout.write(self.style.SUCCESS(f"{user.email} est maintenant administrateur. Reconnectez-vous sur le site."))

    def _ask_password(self, user) -> str:
        for _ in range(3):
            password = getpass("Mot de passe : ")
            if password != getpass("Mot de passe (encore) : "):
                self.stderr.write("Les deux saisies ne correspondent pas.")
                continue
            try:
                validate_password(password, user)
            except ValidationError as e:
                self.stderr.write(" ".join(e.messages))
                continue
            return password
        raise CommandError("Trop d'essais : aucun compte créé.")
