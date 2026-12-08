"""
POST /api/v1/ai/chat/   { "message": str, "history": [{ "role": "user"|"assistant", "content": str }] }
                     -> { "reply": str, "remaining": int }
Erreurs : 400 (question invalide), 401 (non connecté), 429 (limite du jour), 503 (IA indisponible).
"""

import re

from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.models import PlatformConfig
from finance.models import AIConversation, AIMessage

from . import provider
from .context import SYSTEM, build

MAX_QUESTION = 500
MAX_HISTORY = 10
MAX_HISTORY_ITEM = 2000


def used_today(user) -> int:
    start = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
    return AIMessage.objects.filter(conversation__user=user, role=AIMessage.Role.USER, created_at__gte=start).count()


class ChatView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "ai"

    def post(self, request):
        user = request.user
        question = request.data.get("message")
        if not isinstance(question, str) or not question.strip():
            return Response({"detail": "Posez une question.", "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
        question = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", question).strip()
        if len(question) > MAX_QUESTION:
            return Response({"detail": f"Question trop longue : {MAX_QUESTION} caractères au maximum.", "code": "invalid"}, status=status.HTTP_400_BAD_REQUEST)

        history = request.data.get("history") or []
        if not isinstance(history, list):
            history = []
        turns = [
            {"role": h["role"], "content": h["content"][:MAX_HISTORY_ITEM]}
            for h in history[-MAX_HISTORY:]
            if isinstance(h, dict) and h.get("role") in ("user", "assistant") and isinstance(h.get("content"), str)
        ]

        quota = PlatformConfig.get().ai_daily_quota
        used = used_today(user)
        if used >= quota:
            return Response({"detail": f"Vous avez posé vos {quota} questions du jour. Pocket AI sera de nouveau disponible demain.", "code": "quota"}, status=status.HTTP_429_TOO_MANY_REQUESTS)

        system = SYSTEM.replace("{context}", build(user))
        if getattr(user, "language", "fr") == "en":
            # Compte en anglais : l'anglais devient la langue par défaut (le français reste possible si la question est en français).
            system += "\n\nLa personne utilise PocketManager en anglais : réponds en anglais par défaut, sauf si elle t’écrit en français."
        messages = [{"role": "system", "content": system}, *turns, {"role": "user", "content": question}]
        try:
            reply = provider.chat(messages)
        except provider.AIUnavailable as e:
            return Response({"detail": str(e), "code": "ai_unavailable"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        # Filet de sécurité : l'écran affiche du texte brut, on retire le gras Markdown éventuel.
        reply = re.sub(r"\*\*(.+?)\*\*", r"\1", reply).replace("**", "")
        if not reply:
            reply = "Je n’ai pas de réponse à cette question. Essayez de la formuler autrement."

        conv = AIConversation.objects.filter(user=user).order_by("-created_at").first() or AIConversation.objects.create(user=user, title="Pocket AI")
        AIMessage.objects.bulk_create([
            AIMessage(conversation=conv, role=AIMessage.Role.USER, content=question),
            AIMessage(conversation=conv, role=AIMessage.Role.ASSISTANT, content=reply[:4000]),
        ])
        return Response({"reply": reply, "remaining": max(0, quota - used - 1)})
