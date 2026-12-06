"""Garde-fous de déploiement."""

import tomllib
from pathlib import Path

from django.test import SimpleTestCase

BACKEND = Path(__file__).resolve().parent.parent


class DependencyListsTests(SimpleTestCase):
    def test_pyproject_matches_requirements(self):
        # Vercel installe depuis pyproject.toml, le développement local depuis requirements.txt.
        reqs = {l.strip() for l in (BACKEND / "requirements.txt").read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")}
        deps = set(tomllib.loads((BACKEND / "pyproject.toml").read_text(encoding="utf-8"))["project"]["dependencies"])
        self.assertEqual(deps, reqs)
