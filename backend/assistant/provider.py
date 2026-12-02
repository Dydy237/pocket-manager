"""
Client du fournisseur d'IA, au format « Chat Completions » d'OpenAI.
Mistral, Groq, OpenRouter, Ollama ou vLLM parlent ce format : on change de fournisseur
en modifiant AI_BASE_URL, AI_MODEL et AI_API_KEY dans .env, sans toucher au code.
La clé ne quitte jamais le serveur.
"""

import logging

import httpx
from django.conf import settings

log = logging.getLogger("pocketmanager.security")


class AIUnavailable(Exception):
    """Le fournisseur ne répond pas ou refuse : message lisible pour l'utilisateur."""


def configured() -> bool:
    return bool(settings.AI_API_KEY and settings.AI_BASE_URL and settings.AI_MODEL)


def chat(messages: list[dict]) -> str:
    if not configured():
        raise AIUnavailable("Pocket AI n’est pas encore configuré sur ce serveur.")
    payload = {"model": settings.AI_MODEL, "messages": messages, "temperature": 0.2, "max_tokens": settings.AI_MAX_TOKENS}
    if settings.AI_REASONING_EFFORT:  # modèles qui « réfléchissent » (gpt-oss…) : réflexion courte, la réponse garde sa place
        payload["reasoning_effort"] = settings.AI_REASONING_EFFORT
    try:
        r = httpx.post(
            f"{settings.AI_BASE_URL.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {settings.AI_API_KEY}", "Content-Type": "application/json"},
            json=payload,
            timeout=settings.AI_TIMEOUT,
        )
    except httpx.HTTPError as e:
        log.warning("Fournisseur IA injoignable : %s", type(e).__name__)
        raise AIUnavailable("Pocket AI ne répond pas pour le moment. Réessayez dans une minute.")
    if r.status_code == 402:
        log.error("Fournisseur IA : aucun abonnement ni budget d'API actif sur le compte (402)")
        raise AIUnavailable("Pocket AI est momentanément indisponible.")
    if r.status_code in (401, 403):
        log.error("Clé d'API IA refusée par le fournisseur (%s)", r.status_code)
        raise AIUnavailable("Pocket AI est momentanément indisponible.")
    if r.status_code == 429:
        raise AIUnavailable("Pocket AI est très sollicité. Réessayez dans une minute.")
    if r.status_code >= 400:
        log.warning("Fournisseur IA : erreur %s", r.status_code)  # jamais le contenu : il peut citer des données
        raise AIUnavailable("Pocket AI ne répond pas pour le moment. Réessayez dans une minute.")
    try:
        text = r.json()["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise AIUnavailable("Pocket AI a renvoyé une réponse illisible. Réessayez.")
    if isinstance(text, list):  # certains fournisseurs renvoient des morceaux
        text = "".join(p.get("text", "") for p in text if isinstance(p, dict))
    return (text or "").strip()
