"""E-mails de compte : vérification, confirmation d'activation, tentative sur une adresse déjà inscrite."""

import logging
import time
from concurrent.futures import ThreadPoolExecutor
from email.utils import make_msgid, parseaddr

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string

log = logging.getLogger("pocketmanager.security")

# Deux envois en parallèle suffisent pour des e-mails de compte ; la file absorbe les pics.
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="email")
RETRY_DELAY = 2.0


def _deliver(msg: EmailMultiAlternatives, template: str) -> bool:
    for attempt in (1, 2):  # une seconde tentative couvre les coupures SMTP passagères
        try:
            msg.send()
            return True
        except Exception:  # un serveur SMTP en panne ne doit ni planter l'API ni révéler quoi que ce soit
            if attempt == 2:
                log.exception("Échec d'envoi de l'e-mail « %s »", template)
            else:
                time.sleep(RETRY_DELAY)
    return False


def _build(user, subject: str, template: str, **ctx) -> EmailMultiAlternatives:
    ctx = {"name": user.name, "site": settings.FRONTEND_URL, **ctx}
    text = render_to_string(f"emails/{template}.txt", ctx)
    html = render_to_string(f"emails/{template}.html", ctx)
    sender_domain = parseaddr(settings.DEFAULT_FROM_EMAIL)[1].rpartition("@")[2] or None
    headers = {
        # Message-ID au nom de notre domaine (et non du nom de la machine) : mieux noté par les filtres anti-spam.
        "Message-ID": make_msgid(domain=sender_domain),
        # E-mail automatique : les répondeurs « absent du bureau » ne doivent pas répondre.
        "Auto-Submitted": "auto-generated",
        "X-Auto-Response-Suppress": "All",
    }
    reply_to = [settings.EMAIL_REPLY_TO] if settings.EMAIL_REPLY_TO else None
    msg = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [user.email], headers=headers, reply_to=reply_to)
    msg.attach_alternative(html, "text/html")
    return msg


def _send(user, subject: str, template: str, **ctx):
    msg = _build(user, subject, template, **ctx)  # rendu ici : erreurs de gabarit visibles tout de suite
    if settings.EMAIL_ASYNC:
        return _pool.submit(_deliver, msg, template)
    return _deliver(msg, template)


def send_verification(user, raw_token: str) -> None:
    # Le jeton voyage dans le fragment (#) : il n'apparaît ni dans les journaux du serveur web ni dans le Referer.
    link = f"{settings.FRONTEND_URL}/verifier-email.html#jeton={raw_token}"
    return _send(user, "Confirmez votre adresse e-mail", "verify", link=link, hours=settings.EMAIL_VERIFICATION_HOURS)


def send_activated(user) -> None:
    return _send(user, "Votre compte PocketManager est activé", "activated", login=f"{settings.FRONTEND_URL}/connexion.html")


def send_already_registered(user) -> None:
    return _send(user, "Une inscription avec votre adresse", "already_registered", login=f"{settings.FRONTEND_URL}/connexion.html", reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")


def send_reset(user, raw_token: str) -> None:
    link = f"{settings.FRONTEND_URL}/nouveau-mot-de-passe.html#jeton={raw_token}"
    return _send(user, "Choisir un nouveau mot de passe", "reset", link=link)


def send_new_login(user, device: str, when) -> None:
    return _send(user, "Nouvelle connexion à votre compte", "new_login", device=device, when=when.strftime("%d/%m/%Y à %H:%M"),
          settings_url=f"{settings.FRONTEND_URL}/app.html#/parametres", reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")


def send_failed_logins(user, count: int) -> None:
    return _send(user, "Tentatives de connexion à votre compte", "failed_logins", count=count, reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")


def send_password_changed(user) -> None:
    return _send(user, "Votre mot de passe a été changé", "password_changed", login=f"{settings.FRONTEND_URL}/connexion.html", reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")


def send_kyc_decision(user, approved: bool, reason: str) -> None:
    if approved:
        return _send(user, "Votre identité est vérifiée", "kyc_approved", app=f"{settings.FRONTEND_URL}/app.html#/tontine")
    return _send(user, "Votre dossier d’identité est à compléter", "kyc_rejected", reason=reason, app=f"{settings.FRONTEND_URL}/app.html#/tontine")


def send_admin_message(user, subject: str, body: str) -> None:
    return _send(user, subject[:120], "admin_message", body=body)


def send_reminder(user, title: str, body: str, link: str) -> None:
    return _send(user, title, "reminder", body=body, link=link, settings_url=f"{settings.FRONTEND_URL}/app.html#/parametres")


def send_support_alert(staff, ticket, body: str) -> None:
    return _send(staff, f"Support : {ticket.subject}"[:120], "support_alert", who=f"{ticket.user.name} ({ticket.user.email})",
                 topic=ticket.get_topic_display(), body=body, link=f"{settings.FRONTEND_URL}/app.html#/admin/support")


def send_support_reply(user, ticket, body: str) -> None:
    return _send(user, f"Réponse à votre demande : {ticket.subject}"[:120], "support_reply", ticket_subject=ticket.subject, body=body,
                 link=f"{settings.FRONTEND_URL}/app.html#/aide")


def send_mfa_changed(user, on: bool) -> None:
    return _send(user, "Double authentification activée" if on else "Double authentification désactivée", "mfa_changed", on=on,
                 settings_url=f"{settings.FRONTEND_URL}/app.html#/parametres", reset=f"{settings.FRONTEND_URL}/mot-de-passe-oublie.html")
