"""Mesure d'audience interne : seulement des compteurs par jour, page et source. Aucun cookie,
aucune adresse IP ni identifiant de visiteur n'est enregistré."""

from django.db import models


class DailyVisit(models.Model):
    day = models.DateField()
    path = models.CharField(max_length=60)
    source = models.CharField(max_length=60, blank=True)  # utm_source, domaine d'origine, « parrainage »… ou vide (direct)
    views = models.PositiveIntegerField(default=0)
    visitors = models.PositiveIntegerField(default=0)  # visiteurs distincts du jour sur cette page (empreinte jetée le soir même)

    class Meta:
        db_table = "daily_visits"
        constraints = [models.UniqueConstraint(fields=["day", "path", "source"], name="daily_visit_unique")]
        indexes = [models.Index(fields=["day"])]
