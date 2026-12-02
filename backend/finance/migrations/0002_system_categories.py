"""Catégories par défaut, proposées à chaque utilisateur (mêmes codes que le front)."""

from django.db import migrations

CATEGORIES = [
    ("salaire", "Salaire", "income", False),
    ("commerce", "Commerce", "income", False),
    ("prestation", "Prestation", "income", False),
    ("transfert-recu", "Transfert reçu", "income", False),
    ("emprunt-recu", "Emprunt reçu", "income", True),
    ("remb-recu", "Remboursement reçu", "income", True),
    ("autre-revenu", "Autre revenu", "income", False),
    ("alimentation", "Alimentation", "expense", False),
    ("transport", "Transport", "expense", False),
    ("logement", "Logement", "expense", False),
    ("sante", "Santé", "expense", False),
    ("education", "Éducation", "expense", False),
    ("loisirs", "Loisirs", "expense", False),
    ("factures", "Factures", "expense", False),
    ("internet", "Internet et téléphone", "expense", False),
    ("pret-accorde", "Prêt accordé", "expense", True),
    ("remb-dette", "Remboursement de dette", "expense", True),
    ("autre-depense", "Autre dépense", "expense", False),
]


def add(apps, _schema):
    Category = apps.get_model("finance", "Category")
    for code, name, kind, locked in CATEGORIES:
        Category.objects.update_or_create(user=None, code=code, defaults={"name": name, "kind": kind, "locked": locked})


def remove(apps, _schema):
    apps.get_model("finance", "Category").objects.filter(user=None, code__in=[c[0] for c in CATEGORIES]).delete()


class Migration(migrations.Migration):
    dependencies = [("finance", "0001_initial")]
    operations = [migrations.RunPython(add, remove)]
