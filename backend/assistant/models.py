from django.db import models


class PublicAIUsage(models.Model):
    """Nombre de questions posées à Pocket AI sur le site public, par jour.
    Aucune question ni réponse n'est gardée : seulement le compteur, pour plafonner le coût."""

    day = models.DateField(unique=True)
    count = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "public_ai_usage"
