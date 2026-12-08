"""
Envoi Web Push (RFC 8030), sans service tiers payant : chiffrement aes128gcm (RFC 8291) et signature VAPID (RFC 8292).

Clés : VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY (base64url), créées par « manage.py generer_cles_push ».
Sans clés, l'envoi est simplement désactivé.
"""

import base64
import json
import logging
import time
from urllib.parse import urlsplit

import http_ece
import httpx
from cryptography.hazmat.primitives.asymmetric import ec
from django.conf import settings
from django.utils import timezone
from py_vapid import Vapid

log = logging.getLogger("pocketmanager.push")
ALLOWED_HOSTS = (
    "fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com",
    ".notify.windows.com", "push.services.mozilla.com",
)


def say(user, fr: str, en: str) -> str:
    """Texte de notification dans la langue du compte."""
    return en if getattr(user, "language", "fr") == "en" else fr


def b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def enabled() -> bool:
    return bool(settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY)


def endpoint_allowed(url: str) -> bool:
    """On n'envoie qu'aux services push connus : un abonnement ne peut pas faire appeler une adresse quelconque."""
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and any(host == h or (h.startswith(".") and host.endswith(h)) for h in ALLOWED_HOSTS)


def _vapid_headers(endpoint: str) -> dict:
    v = Vapid.from_raw(settings.VAPID_PRIVATE_KEY.encode())
    p = urlsplit(endpoint)
    claims = {"aud": f"{p.scheme}://{p.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": settings.VAPID_SUBJECT}
    return v.sign(claims)


def encrypt(payload: bytes, p256dh: str, auth: str) -> bytes:
    server_key = ec.generate_private_key(ec.SECP256R1())
    return http_ece.encrypt(payload, private_key=server_key, dh=b64d(p256dh), auth_secret=b64d(auth), version="aes128gcm")


def prepare(sub, title: str, body: str, url: str = "/app.html", tag: str = "pm", ttl: int = 86400):
    """Chiffre le message pour cet appareil. Renvoie (endpoint, corps, en-têtes), ou None si l'envoi est impossible."""
    if not enabled() or not endpoint_allowed(sub.endpoint):
        return None
    data = json.dumps({"title": title[:80], "body": body[:200], "url": url, "tag": tag}).encode()
    try:
        headers = {**_vapid_headers(sub.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": str(ttl), "Urgency": "normal"}
        return sub.endpoint, encrypt(data, sub.p256dh, sub.auth), headers
    except Exception:
        log.warning("Message push non chiffrable (clé d'abonnement invalide ?)")
        return None


def post(client: httpx.Client, job) -> int:
    """Envoi HTTP seul (sans base de données) : peut tourner dans un fil parallèle. Renvoie le statut, 0 si réseau."""
    endpoint, body, headers = job
    try:
        return client.post(endpoint, content=body, headers=headers).status_code
    except Exception:
        return 0


def record_result(sub, status_code: int) -> bool:
    """Met à jour l'abonnement selon la réponse du service. Un abonnement expiré (404/410) est supprimé."""
    if status_code in (404, 410):
        sub.delete()
        return False
    if not 200 <= status_code < 300:
        sub.failures = min(sub.failures + 1, 100)
        if sub.failures >= 10:
            sub.delete()
        else:
            sub.save(update_fields=["failures"])
        log.warning("Service push : statut %s", status_code)
        return False
    sub.failures, sub.last_ok_at = 0, timezone.now()
    sub.save(update_fields=["failures", "last_ok_at"])
    return True


def send_many(items) -> list[bool]:
    """items : liste de (abonnement, titre, texte, url, tag). Envois HTTP en parallèle, base de données dans ce fil."""
    from concurrent.futures import ThreadPoolExecutor

    jobs = [(sub, prepare(sub, *rest)) for sub, *rest in items]
    todo = [(sub, job) for sub, job in jobs if job]
    with httpx.Client(timeout=8) as c, ThreadPoolExecutor(max_workers=10) as pool:
        codes = list(pool.map(lambda j: post(c, j), [job for _, job in todo]))
    results = {id(sub): record_result(sub, code) for (sub, _), code in zip(todo, codes)}
    return [results.get(id(sub), False) for sub, _ in jobs]


def notify(user, title: str, body: str, url: str = "/app.html", tag: str = "pm") -> int:
    """Envoie à tous les appareils de l'utilisateur. Renvoie le nombre d'envois réussis. Ne lève jamais d'erreur."""
    if not enabled():
        return 0
    from .models import PushSubscription

    try:
        subs = list(PushSubscription.objects.filter(user=user))
        return sum(send_many([(s, title, body, url, tag) for s in subs])) if subs else 0
    except Exception:
        log.exception("Notification push non envoyée")
        return 0
