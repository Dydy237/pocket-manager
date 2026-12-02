# Sécurité de PocketManager

Rapport du test d'intrusion du 2 décembre 2026 (application en local, base d'essai).

## Ce qui a été attaqué, et le résultat

| Attaque | Résultat |
| --- | --- |
| Lire ou modifier les données d'un autre compte en réutilisant ses identifiants (IDOR) | Refusé : 404, comme si l'objet n'existait pas |
| Utiliser le portefeuille ou la catégorie d'un autre compte dans ses propres opérations | Refusé |
| Entrer dans l'espace administrateur avec un compte ordinaire | Refusé par l'interface et par l'API (403) |
| Se donner des droits (`is_staff`, `user_id`) dans une requête | Champs ignorés |
| Injection de script (XSS) dans descriptions, notes, noms de portefeuille, catégories, objectifs, dettes | Affiché comme du texte sur les 10 écrans, rien exécuté |
| Script injecté dans la page malgré tout | Bloqué par la politique CSP (version de production) |
| Injection de formule dans l'export CSV (`=HYPERLINK(...)`) | **Faille trouvée et corrigée** : neutralisée par une apostrophe |
| Photo piégée (SVG avec script, HTML déguisé, PNG avec HTML collé, GIF, fichier de 3 Mo et plus) | Refusée, ou ré-encodée en WebP propre |
| Jetons JWT falsifiés, expirés, sans signature, détournés | Refusés |
| Vol du jeton de rafraîchissement | Réutilisation détectée : toutes les sessions du compte sont coupées |
| Force brute sur la connexion, y compris en changeant d'IP déclarée | Bloquée après 10 essais |
| Requêtes géantes | **Faille trouvée et corrigée** (crash 500), refusées en 413 |
| Jetons dans le stockage du navigateur | Aucun : jeton d'accès en mémoire, rafraîchissement en cookie HttpOnly |
| Montants invalides (négatifs, décimaux, `NaN`, `1e20`) | Refusés par l'API et par la base |
| Débit d'un portefeuille au-delà de son solde, remboursement au-delà du dû | Refusés |

Défauts d'interface corrigés au passage : barre du haut qui débordait sur téléphone, noms longs qui sortaient des cartes.

## Outils

- 76 tests automatiques Django (`python manage.py test`), dont la majorité simulent des attaques.
- `bandit` (code Python), `pip-audit` et `npm audit` (dépendances) : aucun problème.
- `python manage.py check --deploy` : aucun réglage de production manquant.

## À poser sur le serveur web en production (Nginx)

La CSP est déjà dans chaque page. Ces en-têtes doivent être ajoutés par le serveur, car une page ne peut pas les déclarer elle-même :

```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Frame-Options "DENY" always;
add_header Content-Security-Policy "frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "same-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
```

Et dans `backend/.env` de production : `DJANGO_DEBUG=false`, un `EMAIL_BACKEND` SMTP réel, `NUM_PROXIES=1` derrière Nginx, Redis pour les limites de débit partagées entre processus.
