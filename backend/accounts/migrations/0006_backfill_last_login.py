"""Rattrapage : la date de dernière connexion n'était pas enregistrée. On la reprend du journal de sécurité."""

from django.db import migrations
from django.db.models import Max


def backfill(apps, _schema):
    User = apps.get_model("accounts", "User")
    Event = apps.get_model("accounts", "SecurityEvent")
    last = dict(Event.objects.filter(kind="login_ok", user__isnull=False).values_list("user").annotate(m=Max("at")).values_list("user", "m"))
    for user in User.objects.filter(last_login__isnull=True, pk__in=list(last)):
        user.last_login = last[user.pk]
        user.save(update_fields=["last_login"])


class Migration(migrations.Migration):
    dependencies = [("accounts", "0005_alter_securityevent_kind_passwordresettoken")]
    operations = [migrations.RunPython(backfill, migrations.RunPython.noop)]
