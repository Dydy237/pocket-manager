# Sécurité de PocketManager

Test d'intrusion complet du 3 décembre 2026, sur l'application locale (PostgreSQL 18, Django 6.1, React, Pocket AI sur Groq), avec des comptes de test uniquement.

## 1. Bilan

| | |
| --- | --- |
| Tests automatiques | 124, tous réussis (dont plus de 75 qui simulent des attaques) |
| Analyse du code Python (bandit) | aucun problème |
| Dépendances (pip-audit, npm audit) | aucune vulnérabilité connue |
| Réglages de production (`check --deploy` avec `DJANGO_DEBUG=false`) | aucun problème |
| Failles trouvées lors de ce test | 6, toutes corrigées, chacune avec son test |
| Fonctions manquantes ajoutées | 2 (mot de passe oublié, déconnexion de tous les appareils) |

## 2. Failles trouvées et corrigées

| # | Gravité | Problème | Correction |
| --- | --- | --- | --- |
| 1 | Moyenne | Une date invalide (`"pas-une-date"`, `"2026-02-30"`, un objet) faisait planter le serveur (erreur 500) | Toutes les dates sont contrôlées : format ISO, entre 2000 et l'an prochain ; sinon refus 400 en français |
| 2 | Moyenne | Un texte envoyé sous une autre forme (objet, liste, nombre) faisait planter le serveur | Chaque champ texte est vérifié : texte obligatoire, longueur plafonnée |
| 3 | Moyenne | Un caractère nul (`\u0000`) dans une description faisait planter PostgreSQL ; les caractères d'inversion d'écriture permettaient de maquiller un libellé | Caractères de contrôle et d'inversion retirés de tous les textes (opérations, portefeuilles, objectifs, dettes, catégories, questions à Pocket AI, recherche de l'administration) |
| 4 | Moyenne | Un corps JSON qui n'est pas un objet (liste, JSON imbriqué à l'extrême) faisait planter le serveur : usage possible pour le saturer | Tout corps JSON doit être un objet, sinon refus 400 |
| 5 | Moyenne | Après un changement de mot de passe ou une suspension par l'administrateur, les jetons d'accès déjà émis restaient valables jusqu'à 10 minutes | Version de session dans chaque jeton : changement ou réinitialisation de mot de passe, suspension et « déconnecter partout » coupent immédiatement tous les jetons |
| 6 | Basse | Une adresse d'API inconnue renvoyait une page listant toutes les routes de l'API (en mode développement) | Réponse JSON courte « Introuvable » pour toute route d'API inconnue |
| 7 | Basse | Des montants `NaN` ou `Infinity` et des plafonds de budget envoyés sous forme de liste n'étaient pas tous refusés proprement | Refus 400 |

## 3. Ce qui a résisté

- **Isolation des comptes** : impossible de lire, modifier, supprimer ou réutiliser un portefeuille, une opération ou une catégorie d'un autre compte. Réponse : 404, comme si l'objet n'existait pas.
- **Course aux opérations** : 20 dépenses envoyées en même temps sur un portefeuille de 3 000 FCFA donnent 3 acceptées, 17 refusées et un solde final de 0, jamais négatif.
- **Administration** : refusée aux comptes ordinaires par l'interface et par l'API (403). Aucune donnée financière visible pour l'équipe.
- **Injection de script (XSS)** : du code malveillant dans tous les champs s'affiche comme du texte sur les 10 écrans. La politique de sécurité du contenu (CSP) des pages construites bloque tout script injecté.
- **Jetons** : falsifiés, sans signature, expirés ou détournés, ils sont refusés. La réutilisation d'un jeton volé coupe toutes les sessions du compte.
- **Force brute** : connexion bloquée après 10 essais, même en changeant d'adresse IP déclarée.
- **Comptes** : impossible de savoir si une adresse est inscrite (mêmes réponses, même durée).
- **Pocket AI** : notes piégées ignorées, consignes jamais révélées, hors-sujet refusé. Le site public ne voit aucun compte et il est limité par adresse et par jour.
- **Photos** : SVG, HTML déguisé et PNG piégé sont refusés ou ré-encodés.

## 4. Risques acceptés (en connaissance de cause)

- **Déconnexion d'un seul appareil** : le jeton d'accès de cet appareil reste théoriquement valable jusqu'à 10 minutes. L'application l'efface aussitôt de la mémoire, et « Déconnecter partout » coupe tout immédiatement.
- **L'en-tête `X-Requested-With`** freine seulement les envois depuis un autre site. La vraie protection de Pocket AI public, ce sont ses limites de débit et son plafond quotidien.

## 5. À améliorer avant la mise en ligne

Par ordre de priorité :

1. ~~**Redis pour les limites de débit.**~~ Fait : il suffit d'indiquer `REDIS_URL` dans `backend/.env` en production. Sans elle, chaque processus compte de son côté et les limites deviennent trop larges.
2. **Envoi réel des e-mails** (SMTP, domaine Hostinger) et enregistrements SPF, DKIM et DMARC du domaine, sinon les e-mails finiront en courrier indésirable.
3. **HTTPS et en-têtes du serveur web** (Nginx) :
   ```nginx
   add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
   add_header X-Frame-Options "DENY" always;
   add_header Content-Security-Policy "frame-ancestors 'none'" always;
   add_header X-Content-Type-Options "nosniff" always;
   add_header Referrer-Policy "same-origin" always;
   add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
   ```
   Et dans `backend/.env` : `DJANGO_DEBUG=false`, `NUM_PROXIES=1` derrière Nginx (sinon tous les visiteurs partagent la même adresse et les limites bloquent tout le monde).
4. ~~**Sauvegardes automatiques et chiffrées**~~ Fait : `backend/scripts/sauvegarde.sh` (serveur, chiffrée avec GPG, à lancer chaque nuit par cron) et `sauvegarde.ps1` (ordinateur). Reste à faire un essai de restauration par mois.
5. **Suivi des erreurs** (Sentry ou équivalent) et journaux conservés hors de la console.
6. ~~**Intégration continue**~~ Fait : `.github/workflows/ci.yml` (tests sur PostgreSQL, bandit, pip-audit, réglages de production, npm audit, typage, construction, lint) et Dependabot chaque semaine.
7. **Pagination de `/state/`** : il renvoie tout l'historique. Ça va très bien aujourd'hui, mais ce sera lent après plusieurs années d'opérations.
8. **Tests du frontend** (Vitest, Playwright) : seul le backend a des tests automatiques.
9. **Changer la clé d'API Groq** si elle a été montrée à quelqu'un, et la renouveler régulièrement.

## 6. À ajouter (fonctions)

1. ~~**La PWA**~~ Faite en partie : manifeste, icônes, installation sur téléphone (bouton dans Paramètres), service worker qui ouvre l'application sans réseau et réessaie seul au retour de la connexion. Ne met jamais l'API en cache. **Reste à faire** : saisir des opérations hors ligne et les synchroniser ensuite.
2. ~~**Alerte de connexion**~~ Fait : e-mail lors d'une connexion depuis un navigateur jamais vu, et après 5 échecs en une heure.
3. **Double authentification** facultative (application d'authentification).
4. **Changement d'adresse e-mail** avec confirmation sur l'ancienne et la nouvelle adresse.
5. **Opérations récurrentes** (salaire, loyer, forfait) et import d'un relevé CSV.
6. ~~**Liste des appareils connectés**~~ Fait : dans Paramètres. Déconnecter un appareil coupe aussitôt ses jetons, accès compris.
7. ~~**Rétention des données**~~ Fait : pages Confidentialité et Conditions, commande `python manage.py purger_donnees` à lancer chaque nuit (journal 12 mois, Pocket AI 6 mois, appareils déconnectés 90 jours). **À faire relire par un juriste** au regard de la loi camerounaise n° 2024/017.

## 7. Corrections du 3 décembre (suite)

| Problème | Correction |
| --- | --- |
| L'administration affichait « Jamais connecté » pour tout le monde : la date de dernière connexion n'était jamais enregistrée | Enregistrée à chaque connexion et à chaque ouverture de l'application (au plus une fois par quart d'heure). Les dates passées ont été reprises du journal de sécurité |
| Un jeton de rafraîchissement volé et réutilisé coupait les sessions, mais les jetons d'accès restaient valables jusqu'à 10 minutes | Coupés immédiatement, comme pour un changement de mot de passe |
| Une route d'API inconnue appelée en POST, PUT ou DELETE renvoyait une page HTML de Django au lieu d'une réponse JSON courte | Réponse JSON « Introuvable » pour toutes les méthodes |
