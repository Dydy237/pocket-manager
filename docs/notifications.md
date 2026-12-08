# Notifications push et relances

## Ce que reçoit l'utilisateur

- **Notifications push** sur son téléphone ou son ordinateur (Web Push), une fois activées dans
  **Paramètres → Notifications sur cet appareil**, ou depuis l'invitation sur la page Notifications.
  Sur iPhone, il faut d'abord ajouter PocketManager à l'écran d'accueil (iOS 16.4 ou plus récent).
- **Relances**, chaque jour à 18 h (heure de Douala), au plus une tous les deux jours :
  1. pas de visite depuis 2, 4, 7, 14 puis 30 jours (cinq relances au plus, puis silence jusqu'à son retour) ;
  2. visite récente mais rien noté depuis 2 jours ;
  3. un objectif d'épargne sans versement depuis 7 jours.
  Sans push, seule la relance « pas de visite » part par e-mail. Rien pendant la maintenance.
  L'utilisateur coupe tout en décochant **Rappels** dans ses paramètres.
- **Alertes immédiates** : identité vérifiée ou refusée, bonus de parrainage gagné.

## Mise en service (une fois)

1. Créer les clés depuis le dossier `backend` :

   ```powershell
   .venv\Scripts\python.exe manage.py generer_cles_push
   ```

2. Dans Vercel → projet `pocket-manager` → **Settings → Environment Variables** (Production), ajouter :
   - `VAPID_PUBLIC_KEY` et `VAPID_PRIVATE_KEY` : les deux lignes affichées ;
   - `CRON_SECRET` : une longue valeur aléatoire (par exemple une deuxième clé privée générée par la même commande) ;
   - (facultatif) `VAPID_SUBJECT` : `mailto:support@pocketmanager.shop` par défaut.
3. Redéployer (Deployments → … → Redeploy) pour que les variables soient lues.

Sans ces clés, le site fonctionne normalement : le bouton dit « Les notifications arrivent très bientôt ».

## Qui déclenche les relances : Vercel Cron ou n8n

Les relances sont calculées par l'application elle-même : `GET` ou `POST /api/v1/cron/reminders/`
avec l'en-tête `Authorization: Bearer <CRON_SECRET>`. `?dry=1` calcule sans rien envoyer.
Le plafond d'une relance tous les deux jours rend un double déclenchement sans effet.

- **Vercel Cron (par défaut, rien à installer)** : déclaré dans `vercel.json`, tous les jours à 17 h UTC (18 h à Douala).
  Vercel envoie lui-même `CRON_SECRET`.
- **n8n (en plus ou à la place)** : importer `docs/n8n/relances-pocketmanager.json`
  (Workflows → Import from file), créer un identifiant « Header Auth » avec le nom `Authorization`
  et la valeur `Bearer <CRON_SECRET>`, le choisir dans le nœud « Lancer les relances », puis activer.
  Le nœud « Un problème ? » sépare les passages en erreur ; branchez-y une alerte (e-mail, Telegram, WhatsApp).
  n8n ne lit jamais la base : le port 5432 n'a pas à être ouvert.

Pour tester à la main : `.venv\Scripts\python.exe manage.py envoyer_relances --essai`.
L'espace Admin → **Notifications** montre les relances des 7 derniers jours et combien de personnes sont revenues.
