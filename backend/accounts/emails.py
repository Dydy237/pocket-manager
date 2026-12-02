"""E-mails de compte : vérification, confirmation d'activation, tentative sur une adresse déjà inscrite."""

import logging

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string

log = logging.getLogger("pocketmanager.security")


def _send(user, subject: str, template: str, **ctx) -> None:
    ctx = {"name": user.name, "site": settings.FRONTEND_URL, **ctx}
    text = render_to_string(f"emails/{template}.txt", ctx)
    html = render_to_string(f"emails/{template}.html", ctx)
    msg = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [user.email])
    msg.attach_alternative(html, "text/html")
    try:
        msg.send()
    except Exception:  # un serveur SMTP en panne ne doit ni planter l'API ni révéler quoi que ce soit
        log.exception("Échec d'envoi de l'e-mail « %s »", template)


def send_verification(user, raw_token: str) -> None:
    # Le jeton voyage dans le fragment (#) : il n'apparaît ni dans les journaux du serveur web ni dans le Referer.
    link = f"{settings.FRONTEND_URL}/verifier-email.html#jeton={raw_token}"
    _send(user, "Confirmez votre adresse e-mail", "verify", link=link, hours=settings.EMAIL_VERIFICATION_HOURS)


def send_activated(user) -> None:
    _send(user, "Votre compte PocketManager est activé", "activated", login=f"{settings.FRONTEND_URL}/connexion.html")


def send_already_registered(user) -> None:
    _send(user, "Une inscription avec votre adresse", "already_registered", login=f"{settings.FRONTEND_URL}/connexion.html", reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")


def send_reset(user, raw_token: str) -> None:
    link = f"{settings.FRONTEND_URL}/nouveau-mot-de-passe.html#jeton={raw_token}"
    _send(user, "Choisir un nouveau mot de passe", "reset", link=link)


def send_password_changed(user) -> None:
    _send(user, "Votre mot de passe a été changé", "password_changed", login=f"{settings.FRONTEND_URL}/connexion.html", reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")
