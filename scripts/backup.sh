#!/bin/sh
# Backs up the hosted cockpit: the database, the documents issued (with their
# numbering), the company data (catalogue, plans, conversations, workshop book)
# and the client folders of the Administratif. Run it on the server, from the
# deploy/ folder, every night from cron:
#
#   0 3 * * * cd /opt/hkids/deploy && mkdir -p backups && sh ../scripts/backup.sh >> backups/backup.log 2>&1
#
# Each run writes one dated folder under deploy/backups/ and keeps the last 30
# (BACKUP_KEEP, in the cron line or in the environment, to keep another number).
#
# A backup on the same disk does not survive the loss of the server: with
# deploy/backup-offsite.env (see scripts/backup-offsite.env.example), each
# backup is also encrypted (AES-256, the passphrase stays on the server and with
# the direction) and sent to a bucket of Oracle Object Storage, outside the
# machine. scripts/restore-test.sh proves, each month, that it restores.
set -eu

# The backups hold client data: readable by this account only.
umask 077

stamp=$(date +%Y-%m-%d_%H%M)

# A run writes into a hidden folder and only renames it once every part is
# there, so a failed run never leaves a half backup that looks complete. The
# next run clears what a failed one left.
rm -rf backups/.20*
partial="backups/.$stamp"
mkdir -p "$partial"

docker compose exec -T db pg_dump -U hkids -d hkids --format=custom > "$partial/base.dump"
docker compose exec -T app tar -czf - -C /app/assets/documents generated > "$partial/documents.tar.gz"
docker compose exec -T app tar -czf - -C /app data > "$partial/data.tar.gz"
docker compose exec -T app tar -czf - -C /app archive > "$partial/archive.tar.gz"
# The platform's portal: its accounts, companies and memberships (no business
# data). Its signing key is not kept: a new one is made in a minute and given
# to the cockpits.
docker compose exec -T platform-db pg_dump -U portail -d portail --format=custom > "$partial/portail.dump"

# The client companies of the SaaS (scripts/tenant.sh), each in its own folder.
# A stopped one has nothing new to save: its last backup stays.
for env_file in tenants/*/.env; do
  [ -f "$env_file" ] || continue
  slug=$(grep -E '^TENANT=' "$env_file" | cut -d= -f2-)
  # A company whose database is on the managed instance has its DATABASE_URL
  # in its settings and no database container (scripts/tenant.sh).
  managed_url=$(grep -E '^DATABASE_URL=' "$env_file" | head -n 1 | cut -d= -f2-)
  tenant_file=tenant/docker-compose.yml
  [ -z "$managed_url" ] || tenant_file=tenant/docker-compose.managed.yml
  tenant() {
    TENANT_ENV_FILE="$PWD/$env_file" docker compose -p "tenant-$slug" --env-file "$env_file" -f "$tenant_file" "$@"
  }
  if ! tenant ps --status running -q cockpit | grep -q .; then
    continue
  fi
  mkdir -p "$partial/tenants/$slug"
  if [ -n "$managed_url" ]; then
    # With the company's own account, which reaches its database only; the
    # password goes by the environment, never on a command line.
    rest=${managed_url#postgresql://}
    credentials=${rest%%@*}
    location=${rest#*@}
    hostport=${location%%/*}
    database=${location#*/}
    PGPASSWORD="${credentials#*:}" docker run --rm \
      -e PGHOST="${hostport%%:*}" -e PGPORT="${hostport##*:}" -e PGUSER="${credentials%%:*}" -e PGPASSWORD \
      -e PGDATABASE="${database%%\?*}" -e PGSSLMODE="${MANAGED_DB_SSLMODE:-require}" \
      "${MANAGED_DB_CLIENT_IMAGE:-postgres:17-alpine}" pg_dump --format=custom --no-owner > "$partial/tenants/$slug/base.dump"
  else
    tenant exec -T company-db pg_dump -U cockpit -d cockpit --format=custom > "$partial/tenants/$slug/base.dump"
  fi
  tenant exec -T cockpit tar -czf - -C /app/assets/documents generated > "$partial/tenants/$slug/documents.tar.gz"
  tenant exec -T cockpit tar -czf - -C /app data > "$partial/tenants/$slug/data.tar.gz"
  tenant exec -T cockpit tar -czf - -C /app archive > "$partial/tenants/$slug/archive.tar.gz"
done

mv "$partial" "backups/$stamp"

# The copy outside the server. A failed upload is said in the log and does not
# undo the local backup; the next night sends its own.
if [ -f backup-offsite.env ]; then
  set -a; . ./backup-offsite.env; set +a
  if sh ../scripts/backup-offsite.sh send "backups/$stamp"; then
    echo "$stamp copie hors serveur envoyée"
  else
    echo "$stamp ÉCHEC de la copie hors serveur"
  fi
fi

# Oldest first; everything past the most recent is removed: 30 nightly
# backups unless BACKUP_KEEP says otherwise (a whole number, 1 or more). The
# copies outside the server are not removed from here: the address that sends
# them cannot delete. Their duration is a lifecycle rule of the bucket
# (docs/BACKUP_AND_RESTORE.md, « How long backups are kept »).
keep=${BACKUP_KEEP:-30}
case "$keep" in ''|*[!0-9]*|0) echo "BACKUP_KEEP illisible ($keep) : 30 sauvegardes gardées"; keep=30 ;; esac
ls -1d backups/20* | head -n -"$keep" | xargs -r rm -rf

echo "$stamp sauvegarde faite : $(du -sh "backups/$stamp" | cut -f1)"
