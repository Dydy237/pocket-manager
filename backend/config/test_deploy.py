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


class CompressionTests(__import__("django.test").test.TestCase):
    def test_state_is_gzipped_but_auth_never(self):
        from rest_framework.test import APIClient

        from accounts.models import User

        u = User.objects.create_user("gz@exemple.com", "Mot-de-passe-solide-1", name="Gz", is_email_verified=True)
        c = APIClient()
        c.force_authenticate(u)
        r = c.get("/api/v1/state/", HTTP_ACCEPT_ENCODING="gzip")
        self.assertEqual(r["Content-Encoding"], "gzip")
        login = APIClient().post("/api/v1/auth/login/", {"email": "gz@exemple.com", "password": "Mot-de-passe-solide-1"}, format="json", HTTP_ACCEPT_ENCODING="gzip")
        self.assertEqual(login.status_code, 200)
        self.assertFalse(login.has_header("Content-Encoding"))
