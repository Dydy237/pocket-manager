"""Étape de construction sur Vercel : met la base de production à jour avant la mise en ligne.

Lancé par Vercel (pyproject.toml → [tool.vercel.scripts]) une fois les dépendances installées.
- Production : migrations, puis table des compteurs (limites de débit). Un échec arrête le déploiement :
  le site en ligne reste sur l'ancienne version au lieu de tourner avec une base incomplète.
- Aperçus (branches) : rien n'est touché, pour qu'une branche en essai ne modifie jamais la vraie base.
"""

import os
import subprocess
import sys


def manage(*args: str, env: dict) -> None:
    print("→ manage.py", *args, flush=True)
    subprocess.run([sys.executable, "manage.py", *args], check=True, env=env)


def main() -> None:
    target = os.environ.get("VERCEL_ENV", "")
    if target != "production":
        print(f"Déploiement « {target or 'local'} » : base de données laissée intacte.")
        return
    env = dict(os.environ)
    # Les migrations passent par une connexion directe : le « pooler » de Neon est fait pour les requêtes courtes.
    if env.get("DATABASE_URL_UNPOOLED"):
        env["DATABASE_URL"] = env["DATABASE_URL_UNPOOLED"]
    manage("migrate", "--noinput", env=env)
    manage("createcachetable", env=env)


if __name__ == "__main__":
    main()
