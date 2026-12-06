# E-mails de PocketManager

L'application envoie 7 e-mails de compte : confirmation d'adresse, compte activé, inscription
sur une adresse déjà utilisée, mot de passe oublié, mot de passe changé, nouvelle connexion,
tentatives de connexion échouées. Gabarits : `backend/accounts/templates/emails/`.

## Fonctionnement

- **Développement** : `EMAIL_BACKEND=accounts.mail_dev.DevMailboxBackend`. Rien ne part ;
  chaque e-mail est enregistré en `.html` dans `backend/sent_emails/` et ses liens sont affichés
  dans la console.
- **Production** : SMTP de [Resend](https://resend.com), domaine `pocketmanager.shop`.
- L'envoi se fait **en arrière-plan** (`EMAIL_ASYNC=true`) : l'API répond sans attendre le
  serveur SMTP, et le temps de réponse de « mot de passe oublié » ne trahit plus si une
  adresse est inscrite. Une coupure SMTP est retentée une fois après 2 s ; un échec définitif
  est journalisé (`pocketmanager.security`) sans erreur pour l'utilisateur.
- Garde-fous au démarrage en production : refus d'un backend de développement, d'un expéditeur
  en `.local`, et de `EMAIL_USE_SSL` + `EMAIL_USE_TLS` en même temps.

## Mise en service (une fois)

1. Créer un compte sur resend.com, puis **Domains → Add domain** : `pocketmanager.shop`,
   région `eu-west-1` (Irlande, plus proche des utilisateurs européens et africains).
2. Resend affiche les enregistrements DNS à ajouter dans Hostinger
   (**Domaines → pocketmanager.shop → DNS**). Ajoutés le 06/12/2026 :
   - `TXT resend._domainkey` : clé DKIM (valeur propre au compte Resend) ;
   - `CNAME send` → `send.forge.rmta.net` (SPF et retours d'erreur) ;
   - `CNAME rsend` → `rsend-euw1.forge.rmta.net`.
   Ils sont sur des sous-domaines, donc **sans conflit** avec le SPF de la racine
   (Hostinger Reach). Le DMARC existant (`p=none`) suffit pour démarrer.
3. Cliquer **Verify** dans Resend (quelques minutes à quelques heures).
4. **API Keys → Create** : permission *Sending access*, domaine `pocketmanager.shop`.
   Mettre la clé dans `EMAIL_HOST_PASSWORD` sur le serveur (jamais dans le dépôt).
5. Tester depuis le serveur :

   ```
   python manage.py sendtestemail ton-adresse@gmail.com
   ```

   Vérifier dans Gmail → « Afficher l'original » : SPF, DKIM et DMARC doivent être `PASS`.

## Après le lancement

- Quand les e-mails passent bien depuis quelques semaines, durcir le DMARC :
  `v=DMARC1; p=quarantine; rua=mailto:dmarc@pocketmanager.shop`.
- Offre gratuite Resend : 3 000 e-mails/mois, 100/jour. Au-delà, passer à l'offre payante.
