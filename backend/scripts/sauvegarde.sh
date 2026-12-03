#!/usr/bin/env bash
# Sauvegarde chiffrée de la base PocketManager (serveur Linux de production).
#
# À lancer chaque nuit par cron, par exemple à 2 h 30 :
#   30 2 * * * /srv/pocketmanager/backend/scripts/sauvegarde.sh >> /var/log/pocketmanager-sauvegarde.log 2>&1
#
# Variables (dans l'environnement ou /etc/pocketmanager/sauvegarde.env) :
#   PGHOST, PGPORT, PGUSER, PGDATABASE   connexion (mot de passe dans ~/.pgpass, jamais en clair ici)
#   BACKUP_DIR                           dossier des sauvegardes (défaut : /var/backups/pocketmanager)
#   BACKUP_GPG_RECIPIENT                 clé publique GPG qui chiffre les sauvegardes (obligatoire)
#   BACKUP_KEEP_DAYS                     durée de conservation (défaut : 14 jours)
#
# Restaurer (à essayer une fois par mois sur une base de test) :
#   gpg --decrypt pocketmanager-AAAA-MM-JJ_HHMM.dump.gpg > /tmp/pm.dump
#   createdb pocketmanager_essai && pg_restore --no-owner -d pocketmanager_essai /tmp/pm.dump && rm /tmp/pm.dump

set -euo pipefail
[ -f /etc/pocketmanager/sauvegarde.env ] && . /etc/pocketmanager/sauvegarde.env

: "${PGDATABASE:=pocketmanager}"
: "${BACKUP_DIR:=/var/backups/pocketmanager}"
: "${BACKUP_KEEP_DAYS:=14}"
: "${BACKUP_GPG_RECIPIENT:?Indiquez BACKUP_GPG_RECIPIENT : une sauvegarde non chiffrée exposerait les données des utilisateurs.}"

umask 077
mkdir -p "$BACKUP_DIR"
out="$BACKUP_DIR/pocketmanager-$(date +%F_%H%M).dump.gpg"

# Format personnalisé (compressé), chiffré au fil de l'eau : aucune copie en clair n'est écrite sur le disque.
pg_dump --format=custom --no-owner "$PGDATABASE" | gpg --batch --yes --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$out"

# Une sauvegarde vide ou tronquée ne compte pas.
[ "$(stat -c %s "$out")" -gt 1024 ] || { echo "$(date -Is) ÉCHEC : sauvegarde trop petite ($out)"; exit 1; }

find "$BACKUP_DIR" -name 'pocketmanager-*.dump.gpg' -mtime +"$BACKUP_KEEP_DAYS" -delete
echo "$(date -Is) OK : $out"
