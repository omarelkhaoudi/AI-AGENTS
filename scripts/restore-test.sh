#!/bin/sh
# Proves that the last backup restores, as the CDC asks (section 14): a backup
# that was never restored is a hope. H-KIDS, the platform's portal and every
# client company, each on its own line. Run on the server, from deploy/, by
# hand or each month from cron:
#
#   0 4 1 * * cd /opt/hkids/deploy && sh ../scripts/restore-test.sh >> backups/restore-test.log 2>&1
#
# It takes the most recent backup: the copy outside the server when one is set
# (downloaded and decrypted: the whole way back), the local one otherwise. Each
# database is restored into a PostgreSQL of its own, without network, thrown
# away at the end; the live ones are only read, to count each table on both
# sides. The archives are read through. One company that fails does not stop
# the others from being checked; the run then ends in error.
#
# The counts may differ for tables written since the backup was made (one
# night at most): that is normal. A table missing from the backup, or empty in
# it while the live one is not, is an error; so is a running company that the
# backup does not hold, unless it was created since.
set -eu
umask 077

latest=$(ls -1d backups/20* 2>/dev/null | tail -n 1)
[ -n "$latest" ] || { echo "$(date +%F) ÉCHEC : aucune sauvegarde dans backups/"; exit 1; }
stamp=$(basename "$latest")
work=$(mktemp -d)
# One name, so that a run cut short leaves nothing the next does not clear.
scratch="restore-test-db"
cleanup() {
  docker rm -f -v "$scratch" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

source="locale"
folder="$latest"
if [ -f backup-offsite.env ]; then
  set -a; . ./backup-offsite.env; set +a
  source="hors serveur (téléchargée et déchiffrée)"
  if ! sh ../scripts/backup-offsite.sh fetch "$stamp" "$work"; then
    echo "$(date +%F) ÉCHEC : sauvegarde $stamp, copie hors serveur illisible ou absente"
    exit 1
  fi
  folder="$work/$stamp"
fi

# Two settings of the managed instance, when there is one; its administrator
# password, in the same file, is not read.
managed_setting() {
  [ ! -f managed-db.env ] || grep -E "^$1=" managed-db.env | head -n 1 | cut -d= -f2- | tr -d "\"'"
}
sslmode=$(managed_setting MANAGED_DB_SSLMODE)
image=$(managed_setting MANAGED_DB_CLIENT_IMAGE)
image=${image:-postgres:17-alpine}

docker rm -f -v "$scratch" >/dev/null 2>&1 || true
docker run -d --name "$scratch" --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$image" >/dev/null
# By the address and not the socket: the image starts a first server, on its
# socket only, while it prepares itself.
tries=0
until docker exec "$scratch" pg_isready -q -h 127.0.0.1 -U postgres >/dev/null 2>&1; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || { echo "$(date +%F) ÉCHEC : la base temporaire ne démarre pas"; exit 1; }
  sleep 1
done

# Each table and its number of rows: « name|rows ».
cat > "$work/count.sql" <<'SQL'
select format('select %L, count(*) from public.%I', table_name, table_name)
from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
order by table_name
\gexec
SQL

# Read-only on the live databases.
live_hkids() { docker compose exec -T db psql -X -U hkids -d hkids "$@"; }
live_portal() { docker compose exec -T platform-db psql -X -U portail -d portail "$@"; }
tenant() {
  TENANT_ENV_FILE="$PWD/$env_file" docker compose -p "tenant-$slug" --env-file "$env_file" -f "$tenant_file" "$@"
}
live_tenant() {
  if [ -z "$managed_url" ]; then
    tenant exec -T company-db psql -X -U cockpit -d cockpit "$@"
    return
  fi
  # With the company's own account, which reaches its database only; the
  # password goes by the environment, never on a command line.
  rest=${managed_url#postgresql://}
  credentials=${rest%%@*}
  location=${rest#*@}
  hostport=${location%%/*}
  database=${location#*/}
  PGPASSWORD="${credentials#*:}" docker run --rm -i \
    -e PGHOST="${hostport%%:*}" -e PGPORT="${hostport##*:}" -e PGUSER="${credentials%%:*}" -e PGPASSWORD \
    -e PGDATABASE="${database%%\?*}" -e PGSSLMODE="${sslmode:-require}" \
    "$image" psql -X "$@"
}

failures=0
passed=0
failed() {
  echo "$(date +%F) ÉCHEC $1 : sauvegarde $stamp ($source), $2"
  failures=$((failures + 1))
}

# check <name> <dump> <how the live one is read> [archive...]
check() {
  name=$1
  dump=$2
  live=$3
  shift 3
  for archive in "$@"; do
    if [ ! -s "$archive" ] || ! tar -tzf "$archive" >/dev/null 2>&1; then
      failed "$name" "archive absente ou illisible : $(basename "$archive")"
      return 0
    fi
  done
  if [ ! -s "$dump" ]; then
    failed "$name" "base absente ou vide : $(basename "$dump")"
    return 0
  fi
  if ! docker exec "$scratch" dropdb -U postgres --if-exists essai >/dev/null 2>&1 \
    || ! docker exec "$scratch" createdb -U postgres essai; then
    failed "$name" "la base temporaire ne répond plus"
    return 0
  fi
  if ! docker exec -i "$scratch" pg_restore -U postgres -d essai --no-owner --no-privileges --exit-on-error < "$dump"; then
    failed "$name" "la base ne se restaure pas (raison ci-dessus)"
    return 0
  fi
  if ! docker exec -i "$scratch" psql -X -U postgres -d essai -Atq -v ON_ERROR_STOP=1 < "$work/count.sql" > "$work/restored" \
    || ! "$live" -Atq -v ON_ERROR_STOP=1 < "$work/count.sql" > "$work/live"; then
    failed "$name" "les tables n'ont pas pu être comptées (raison ci-dessus)"
    return 0
  fi
  problems=$(awk -F'|' '
    FILENAME == ARGV[1] { rows[$1] = $2; next }
    !($1 in rows) { printf " %s(absente/%s)", $1, $2; next }
    rows[$1] == 0 && $2 > 0 { printf " %s(0/%s)", $1, $2 }
  ' "$work/restored" "$work/live")
  tables=$(grep -c . "$work/live" || true)
  if [ "$tables" -eq 0 ]; then
    failed "$name" "aucune table dans la base en service"
  elif [ -n "$problems" ]; then
    failed "$name" "tables manquantes ou vides :$problems"
  else
    echo "$(date +%F) $name : restauration réussie, $tables tables comparées"
    passed=$((passed + 1))
  fi
}

check "H-KIDS" "$folder/base.dump" live_hkids "$folder/documents.tar.gz" "$folder/data.tar.gz" "$folder/archive.tar.gz"
check "portail" "$folder/portail.dump" live_portal

# When the backup began, to tell a company it forgot from one created since.
day=${stamp%_*}
hour=${stamp#*_}
began=$(date -d "$day ${hour%??}:${hour#??}" +%s 2>/dev/null || echo 0)

for env_file in tenants/*/.env; do
  [ -f "$env_file" ] || continue
  slug=$(grep -E '^TENANT=' "$env_file" | cut -d= -f2-)
  managed_url=$(grep -E '^DATABASE_URL=' "$env_file" | head -n 1 | cut -d= -f2- || true)
  tenant_file=tenant/docker-compose.yml
  [ -z "$managed_url" ] || tenant_file=tenant/docker-compose.managed.yml
  saved="$folder/tenants/$slug"
  if ! running=$(tenant ps --status running -q cockpit); then
    failed "$slug" "l'état du cockpit n'a pas pu être lu (raison ci-dessus)"
    continue
  fi
  if [ -z "$running" ]; then
    # backup.sh leaves a stopped company out: its last backup is an older one.
    last=$(ls -1d backups/20*/tenants/"$slug" 2>/dev/null | tail -n 1 | cut -d/ -f2)
    if [ -n "$last" ]; then
      echo "$(date +%F) $slug : arrêtée, non vérifiée ; dernière sauvegarde sur le serveur : $last"
    else
      echo "$(date +%F) ATTENTION $slug : arrêtée, et plus aucune sauvegarde sur le serveur"
    fi
    continue
  fi
  if [ ! -d "$saved" ]; then
    # The folder's birth, 0 where the disk does not keep it.
    born=$(stat -c %W "$(dirname "$env_file")" 2>/dev/null || echo 0)
    case "$born" in ''|*[!0-9]*) born=0 ;; esac
    if [ "$began" -gt 0 ] && [ "$born" -gt "$began" ]; then
      echo "$(date +%F) $slug : créée après la sauvegarde $stamp, à vérifier à la prochaine"
    else
      failed "$slug" "l'entreprise n'est pas dans la sauvegarde"
    fi
    continue
  fi
  check "$slug" "$saved/base.dump" live_tenant "$saved/documents.tar.gz" "$saved/data.tar.gz" "$saved/archive.tar.gz"
done

if [ "$failures" -gt 0 ]; then
  echo "$(date +%F) ÉCHEC : sauvegarde $stamp ($source), $failures en échec, $passed restaurées."
  exit 1
fi
echo "$(date +%F) restauration réussie : sauvegarde $stamp ($source), $passed bases restaurées et comparées, archives lisibles."
