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


# Comptes anglophones (inscrits depuis /en/) : gabarits emails/en/, objets traduits, liens vers les pages /en/.
EN_SUBJECTS = {
    "verify": "Confirm your email address", "activated": "Your PocketManager account is active",
    "already_registered": "A sign-up with your address", "reset": "Choose a new password",
    "new_login": "New sign-in to your account", "failed_logins": "Sign-in attempts on your account",
    "password_changed": "Your password has been changed", "kyc_approved": "Your identity is verified",
    "kyc_rejected": "Your identity file needs to be completed",
}
EN_PAGES = {
    "/connexion.html": "/en/sign-in.html", "/inscription.html": "/en/sign-up.html", "/mot-de-passe-oublie.html": "/en/forgot-password.html",
    "/nouveau-mot-de-passe.html": "/en/new-password.html", "/verifier-email.html": "/en/verify-email.html",
}


def is_en(user) -> bool:
    return getattr(user, "language", "fr") == "en"


def _localise(user, subject: str, template: str, ctx: dict):
    if not is_en(user):
        return subject, f"emails/{template}", ctx
    for k, v in list(ctx.items()):
        if isinstance(v, str) and v.startswith(settings.FRONTEND_URL):
            for fr, en in EN_PAGES.items():
                v = v.replace(f"{settings.FRONTEND_URL}{fr}", f"{settings.FRONTEND_URL}{en}")
            ctx[k] = v
    if template == "support_reply":
        subject = f"Reply to your request: {ctx.get('ticket_subject', '')}"[:120]
    elif template == "mfa_changed":
        subject = "Two-factor authentication turned on" if ctx.get("on") else "Two-factor authentication turned off"
    return EN_SUBJECTS.get(template, subject), f"emails/en/{template}", ctx


def _build(user, subject: str, template: str, **ctx) -> EmailMultiAlternatives:
    ctx = {"name": user.name, "site": settings.FRONTEND_URL, **ctx}
    subject, base, ctx = _localise(user, subject, template, ctx)
    text = render_to_string(f"{base}.txt", ctx)
    html = render_to_string(f"{base}.html", ctx)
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
    return _send(user, "Nouvelle connexion à votre compte", "new_login", device=device, when=when.strftime("%d/%m/%Y at %H:%M" if is_en(user) else "%d/%m/%Y à %H:%M"),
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
