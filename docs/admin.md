# Créer un administrateur

Un administrateur a accès à l'espace **Admin** du site (statistiques, comptes, journal).
La commande `creer_admin` crée le compte, déjà vérifié, ou donne les droits à un compte existant.
Le mot de passe est demandé sans s'afficher et suit les mêmes règles que sur le site.

## En local

```powershell
cd backend
.venv\Scripts\python.exe manage.py creer_admin
```

## En production (pocketmanager.shop)

Vercel ne permet pas de lancer de commande sur le serveur : on lance la commande depuis ce PC,
connectée directement à la base Neon.

1. Récupérer l'adresse de la base : Vercel → projet `pocket-manager` → **Storage** → la base Neon →
   onglet **.env.local** → **Show secret** → copier la valeur de `DATABASE_URL_UNPOOLED`.
2. Dans PowerShell, depuis le dossier `backend` :

   ```powershell
   $env:DATABASE_URL = Read-Host "Adresse de la base Neon"
   .venv\Scripts\python.exe manage.py creer_admin
   Remove-Item Env:DATABASE_URL
   ```

   `Read-Host` garde l'adresse (qui contient le mot de passe de la base) hors de l'historique du terminal.
   La commande affiche d'abord le serveur utilisé : il doit se terminer par `neon.tech`.
3. Se connecter sur https://pocketmanager.shop avec ce compte : le menu **Admin** apparaît.

Pour retirer les droits plus tard : depuis l'espace Admin, ou en repassant `is_staff` à faux dans la base.
