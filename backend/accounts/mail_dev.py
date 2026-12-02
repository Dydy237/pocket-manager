"""
Boîte aux lettres de développement.

Les e-mails ne partent pas : chacun est enregistré dans backend/sent_emails/ en fichier .html
lisible (double-clic : il s'ouvre dans le navigateur, bouton cliquable), et ses liens sont
affichés dans la console du serveur. L'ancien format brut (.log, encodé en quoted-printable)
transformait « = » en « =3D » et coupait les lignes : les liens copiés depuis ce fichier étaient faux.

Ne jamais utiliser en production : l'envoi réel passe par le backend SMTP.
"""

import html
import re
from datetime import datetime
from pathlib import Path

from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

LINK = re.compile(r"https?://\S+")


class DevMailboxBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        folder = Path(settings.EMAIL_FILE_PATH)
        folder.mkdir(parents=True, exist_ok=True)
        for msg in email_messages:
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            slug = re.sub(r"[^a-z0-9]+", "-", msg.subject.lower()).strip("-")[:40]
            body_html = next((c for c, mime in getattr(msg, "alternatives", []) if mime == "text/html"), None)
            if body_html is None:
                body_html = f"<pre>{html.escape(msg.body)}</pre>"
            header = (
                '<div style="font:14px Arial,sans-serif;background:#fff8d6;border-bottom:1px solid #e0d58a;padding:12px 24px">'
                "<strong>E-mail de développement, non envoyé.</strong> "
                f"À : {html.escape(', '.join(msg.to))}, objet : {html.escape(msg.subject)}</div>"
            )
            (folder / f"{stamp}-{slug}.html").write_text(header + body_html, encoding="utf-8")
            print(f"\n[e-mail de dev] À {', '.join(msg.to)} : {msg.subject}", flush=True)
            for link in dict.fromkeys(LINK.findall(msg.body)):
                print(f"[e-mail de dev] Lien : {link}", flush=True)
        return len(email_messages)
