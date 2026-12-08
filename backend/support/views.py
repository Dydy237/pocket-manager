"""
Support : l'utilisateur écrit depuis l'application, l'équipe répond depuis l'espace Admin.
- Nouveau message d'un utilisateur : e-mail à chaque membre de l'équipe (et compteur dans la cloche admin).
- Réponse de l'équipe : e-mail + notification push à l'utilisateur.
Un utilisateur ne voit que ses propres conversations ; l'équipe ne voit ici aucune donnée financière.
"""

from django.db import transaction
from rest_framework import status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts import emails
from accounts.admin_api import AdminView
from accounts.models import User
from finance import services as S

from .models import Message, Ticket

MAX_OPEN = 5


def clean(value, label, lo, hi, oneline=False) -> str:
    v = str(value or "").strip()
    if not lo <= len(v) <= hi:
        raise S.RuleError(f"{label} : entre {lo} et {hi} caractères.")
    if "\x00" in v or (oneline and ("\n" in v or "\r" in v)):
        raise S.RuleError(f"{label} : caractères non autorisés.")
    return v


def ticket_dict(t: Ticket, staff=False) -> dict:
    d = {
        "id": str(t.id), "topic": t.topic, "topicLabel": t.get_topic_display(), "subject": t.subject, "status": t.status,
        "createdAt": t.created_at.isoformat(), "updatedAt": t.updated_at.isoformat(),
        "messages": [{"fromStaff": m.from_staff, "body": m.body, "at": m.created_at.isoformat()} for m in t.messages.all()],
    }
    if staff:
        d.update(email=t.user.email, name=t.user.name)
    return d


def _alert_team(t: Ticket, body: str):
    for staff in User.objects.filter(is_staff=True, is_active=True, is_email_verified=True):
        emails.send_support_alert(staff, t, body)


class UserCommand(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "support"

    def handle_exception(self, exc):
        if isinstance(exc, S.RuleError):
            return Response({"detail": str(exc), "code": "rule"}, status=400)
        if isinstance(exc, S.NotFound):
            return Response({"detail": "Introuvable.", "code": "not_found"}, status=404)
        return super().handle_exception(exc)


class Tickets(UserCommand):
    def get(self, request):
        qs = Ticket.objects.filter(user=request.user).prefetch_related("messages").order_by("-updated_at")[:50]
        return Response([ticket_dict(t) for t in qs])

    def post(self, request):
        d = request.data
        topic = d.get("topic") if d.get("topic") in Ticket.Topic.values else Ticket.Topic.OTHER
        subject = clean(d.get("subject"), "L’objet", 3, 120, oneline=True)
        body = clean(d.get("body"), "Le message", 10, 3000)
        if Ticket.objects.filter(user=request.user).exclude(status=Ticket.Status.CLOSED).count() >= MAX_OPEN:
            raise S.RuleError("Vous avez déjà plusieurs demandes en cours. Répondez dans l’une d’elles.")
        with transaction.atomic():
            t = Ticket.objects.create(user=request.user, topic=topic, subject=subject)
            Message.objects.create(ticket=t, author=request.user, body=body)
        _alert_team(t, body)
        return Response(ticket_dict(t), status=status.HTTP_201_CREATED)


class TicketReply(UserCommand):
    def post(self, request, pk):
        t = Ticket.objects.filter(pk=pk, user=request.user).first() if S_uuid(pk) else None
        if t is None:
            raise S.NotFound()
        body = clean(request.data.get("body"), "Le message", 2, 3000)
        Message.objects.create(ticket=t, author=request.user, body=body)
        t.status = Ticket.Status.OPEN
        t.save(update_fields=["status", "updated_at"])
        _alert_team(t, body)
        return Response(ticket_dict(t))


def S_uuid(v) -> bool:
    import uuid

    try:
        uuid.UUID(str(v))
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------- Équipe


class AdminTickets(AdminView):
    def get(self, request):
        st = request.query_params.get("statut") or "open"
        qs = Ticket.objects.select_related("user").prefetch_related("messages")
        qs = qs.filter(status=st) if st in Ticket.Status.values else qs
        qs = qs.order_by("updated_at" if st == "open" else "-updated_at")[:200]
        counts = {s: Ticket.objects.filter(status=s).count() for s in Ticket.Status.values}
        return Response({"items": [ticket_dict(t, staff=True) for t in qs], "counts": counts})


class AdminTicketReply(AdminView):
    def post(self, request, pk):
        from accounts.views import record
        from accounts.models import SecurityEvent
        from notifications.webpush import notify, say

        t = Ticket.objects.select_related("user").filter(pk=pk).first() if S_uuid(pk) else None
        if t is None:
            raise S.NotFound()
        if request.data.get("close"):
            t.status = Ticket.Status.CLOSED
            t.save(update_fields=["status", "updated_at"])
            return Response(ticket_dict(t, staff=True))
        body = clean(request.data.get("body"), "La réponse", 2, 3000)
        Message.objects.create(ticket=t, author=request.user, from_staff=True, body=body)
        t.status = Ticket.Status.ANSWERED
        t.save(update_fields=["status", "updated_at"])
        emails.send_support_reply(t.user, t, body)
        notify(t.user, say(t.user, "Réponse du support", "Reply from support"), t.subject, "/app.html#/aide", "support")
        record(SecurityEvent.Kind.ADMIN_ACTION, request, request.user, f"Réponse support : {t.user.email}"[:200])
        return Response(ticket_dict(t, staff=True))
