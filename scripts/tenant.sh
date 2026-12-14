#!/bin/sh
# The client companies of the SaaS, one isolated cockpit each, on the server
# that runs H-KIDS. Run from /opt/hkids, after H-KIDS' own deployment
# (deploy/docker-compose.yml) is up: its Caddy serves every company's address
# and its image runs every company's cockpit.
#
#   sh scripts/tenant.sh create <slug> --name="Atelier Exemple" --plan=starter \
#        [--domain=exemple.hkids-cockpit.duckdns.org] [--city=Fès] \
#        [--leaders="Sara"] [--activity="..."] [--address="ligne 1|ligne 2"] \
#        [--email=...] [--phone=...] [--legal="ICE ... - RC ..."] \
#        [--payment-plans="50 % à la commande ; 50 % à la livraison | 100 % à la commande"] \
#        [--currency=MAD|EUR|USD] [--vat-rates="20,14,10"] \
#        [--plan-label="Atelier"] [--max-users=5] [--max-agents=none] [--ai-budget=30]
#        [--modules=commercial,finance|all] [--storage-mb=500|none]
#                                           (an offer of the portal: its name and limits,
#                                            « none » for no limit; scripts/provision.sh
#                                            gives them)
#   sh scripts/tenant.sh user <slug> --id=sara --email=sara@exemple.ma [--name=Sara] [--role=leader]
#   sh scripts/tenant.sh list
#   sh scripts/tenant.sh upgrade            (after a new version of H-KIDS' image)
#   sh scripts/tenant.sh export <slug>      (all of a company's data, in one archive)
#   sh scripts/tenant.sh restore <slug> --from=deploy/exports/<slug>-<date>.tar.gz --confirm=<slug>
#                                           (that company back to an export; the others untouched)
#   sh scripts/tenant.sh stop <slug>        (the cockpit stops, its data is kept)
#   sh scripts/tenant.sh start <slug>
#   sh scripts/tenant.sh suspend <slug>     (unpaid subscription: read only, data kept)
#   sh scripts/tenant.sh resume <slug>      (paid again: the cockpit works as before)
#   sh scripts/tenant.sh plan <slug> --plan=business [--plan-label="Atelier"] \
#        [--max-users=10] [--max-agents=none] [--ai-budget=60]
#                                           (another offer: its limits, the data kept)
#   sh scripts/tenant.sh delete <slug> --confirm=<slug>
#                                           (for good: stopped first, exported within 7 days)
#
# Each company's settings are in deploy/tenants/<slug>/.env (readable by this
# account only). The company's own WhatsApp and Meta keys go there too.
#
# The company's database is a PostgreSQL container beside its cockpit, or,
# when deploy/managed-db.env names a managed instance (see
# deploy/managed-db.env.example and docs/SERVEUR-DE-TEST.md), its own
# database and account on that instance. A company keeps the kind it was
# created with; every command above works for both.
set -eu
umask 077

ROOT=$(pwd)
TENANTS="$ROOT/deploy/tenants"
CADDY_SITES="$ROOT/deploy/tenants-caddy"
COMPOSE_FILE="$ROOT/deploy/tenant/docker-compose.yml"
MANAGED_COMPOSE_FILE="$ROOT/deploy/tenant/docker-compose.managed.yml"
MAIN_ENV="$ROOT/deploy/.env"
# The managed PostgreSQL instance, when there is one: in its own file, so its
# administrator password never enters a cockpit (deploy/.env is H-KIDS'
# cockpit's environment).
MANAGED_ENV="$ROOT/deploy/managed-db.env"

fail() {
  echo "Erreur : $*" >&2
  exit 1
}

[ -f "$COMPOSE_FILE" ] || fail "lancer depuis /opt/hkids (deploy/tenant/docker-compose.yml introuvable)."

option() {
  name=$1
  shift
  for argument in "$@"; do
    case "$argument" in
      --"$name"=*) printf '%s' "${argument#--"$name"=}"; return ;;
    esac
  done
}

check_slug() {
  printf '%s' "$1" | grep -Eq '^[a-z0-9][a-z0-9-]{1,29}$' || fail "identifiant « $1 » : 2 à 30 caractères, minuscules, chiffres et tirets."
  [ "$1" != "hkids" ] || fail "« hkids » est l'entreprise pilote."
}

# One value of an .env, never shown, without the quotes around it
# (DOMAIN="x.duckdns.org" is x.duckdns.org).
env_value() {
  grep -E "^$2=" "$1" 2>/dev/null | head -n 1 | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# A company whose database is on the managed PostgreSQL instance
# (deploy/managed-db.env when it was created) has a DATABASE_URL in
# its settings and no database container; the others are as before.
is_managed() {
  grep -q '^DATABASE_URL=' "$TENANTS/$1/.env" 2>/dev/null
}

compose() {
  slug=$1
  shift
  env_file="$TENANTS/$slug/.env"
  [ -f "$env_file" ] || fail "aucune entreprise « $slug »."
  compose_file="$COMPOSE_FILE"
  if is_managed "$slug"; then
    compose_file="$MANAGED_COMPOSE_FILE"
  fi
  TENANT_ENV_FILE="$env_file" docker compose -p "tenant-$slug" --env-file "$env_file" -f "$compose_file" "$@"
}

# The name of a company's database and of its account on the managed instance:
# « atelier-exemple » is c_atelier_exemple (a slug has no « _ », so two
# companies never share one).
managed_name() {
  printf 'c_%s' "$(printf '%s' "$1" | tr '-' '_')"
}

# A PostgreSQL client against the managed instance, from a throwaway container:
# the server needs none installed. The password goes by the environment, never
# on a command line (where « ps » would show it).
#   pg_client <host> <port> <user> <password> <database> <command...>
pg_client() {
  db_host=$1 db_port=$2 db_user=$3 db_password=$4 db_database=$5
  shift 5
  db_sslmode=$(env_value "$MANAGED_ENV" MANAGED_DB_SSLMODE)
  db_image=$(env_value "$MANAGED_ENV" MANAGED_DB_CLIENT_IMAGE)
  PGPASSWORD="$db_password" docker run --rm -i \
    -e PGHOST="$db_host" -e PGPORT="$db_port" -e PGUSER="$db_user" -e PGPASSWORD \
    -e PGDATABASE="$db_database" -e PGSSLMODE="${db_sslmode:-require}" \
    "${db_image:-postgres:17-alpine}" "$@"
}

# As the instance's administrator: to create and to drop a company's database.
managed_admin() {
  admin_host=$(env_value "$MANAGED_ENV" MANAGED_DB_HOST)
  admin_user=$(env_value "$MANAGED_ENV" MANAGED_DB_ADMIN_USER)
  admin_password=$(env_value "$MANAGED_ENV" MANAGED_DB_ADMIN_PASSWORD)
  admin_port=$(env_value "$MANAGED_ENV" MANAGED_DB_PORT)
  admin_database=$(env_value "$MANAGED_ENV" MANAGED_DB_ADMIN_DATABASE)
  [ -n "$admin_host" ] && [ -n "$admin_user" ] && [ -n "$admin_password" ] || fail "MANAGED_DB_HOST, MANAGED_DB_ADMIN_USER et MANAGED_DB_ADMIN_PASSWORD sont à renseigner dans deploy/managed-db.env."
  pg_client "$admin_host" "${admin_port:-5432}" "$admin_user" "$admin_password" "${admin_database:-postgres}" "$@"
}

# As the company itself, with the account of its own DATABASE_URL
# (postgresql://user:password@host:port/database?...): it reaches its database
# and no other, so an export or a restore cannot touch another company's.
managed_tenant() {
  tenant_slug=$1
  shift
  tenant_url=$(env_value "$TENANTS/$tenant_slug/.env" DATABASE_URL)
  tenant_rest=${tenant_url#postgresql://}
  tenant_credentials=${tenant_rest%%@*}
  tenant_location=${tenant_rest#*@}
  tenant_hostport=${tenant_location%%/*}
  tenant_database=${tenant_location#*/}
  pg_client "${tenant_hostport%%:*}" "${tenant_hostport##*:}" "${tenant_credentials%%:*}" "${tenant_credentials#*:}" "${tenant_database%%\?*}" "$@"
}

# The company's own database and account on the managed instance. The account
# owns its database and nothing else; nobody but it (and the administrator)
# may connect to that database, and it may open a few connections only, so
# one company cannot take the instance's. Sets managed_url.
create_managed_database() {
  managed_role=$(managed_name "$1")
  managed_password=$(openssl rand -hex 24)
  managed_host=$(env_value "$MANAGED_ENV" MANAGED_DB_HOST)
  managed_port=$(env_value "$MANAGED_ENV" MANAGED_DB_PORT)
  managed_limit=$(env_value "$MANAGED_ENV" MANAGED_DB_CONNECTION_LIMIT)
  managed_params=$(env_value "$MANAGED_ENV" MANAGED_DB_URL_PARAMS)
  managed_admin psql -v ON_ERROR_STOP=1 -q <<SQL
CREATE ROLE "$managed_role" LOGIN PASSWORD '$managed_password' CONNECTION LIMIT ${managed_limit:-10};
GRANT "$managed_role" TO CURRENT_USER;
CREATE DATABASE "$managed_role" OWNER "$managed_role";
REVOKE ALL ON DATABASE "$managed_role" FROM PUBLIC;
SQL
  # Encrypted on the way; « uselibpqcompat » has the application read
  # sslmode=require as PostgreSQL's own clients do.
  managed_url="postgresql://$managed_role:$managed_password@$managed_host:${managed_port:-5432}/$managed_role?schema=public&${managed_params:-sslmode=require&uselibpqcompat=true}"
}

drop_managed_database() {
  managed_role=$(managed_name "$1")
  managed_admin psql -v ON_ERROR_STOP=1 -q <<SQL
DROP DATABASE IF EXISTS "$managed_role" WITH (FORCE);
DROP ROLE IF EXISTS "$managed_role";
SQL
}

reload_caddy() {
  (cd "$ROOT/deploy" && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile)
}

# The company's address, served by H-KIDS' Caddy with the same protections.
write_site() {
  env_file="$TENANTS/$1/.env"
  {
    echo "# $(env_value "$env_file" COMPANY_NAME)"
    echo "$(env_value "$env_file" DOMAIN) {"
    echo "	import cockpit"
    echo "	reverse_proxy $1-app:3000 {"
    echo "		lb_try_duration 30s"
    echo "	}"
    echo "}"
  } > "$CADDY_SITES/$1.caddy"
}

# A value written in an .env on one line, quoted, so a space or a « # » stays.
quoted() {
  printf '"%s"' "$(printf '%s' "$1" | tr -d '"\n\r')"
}

create() {
  slug=$1
  shift
  check_slug "$slug"
  [ ! -e "$TENANTS/$slug" ] || fail "l'entreprise « $slug » existe déjà."
  name=$(option name "$@")
  plan=$(option plan "$@")
  [ -n "$name" ] || fail "--name est obligatoire (nom imprimé sur les documents)."
  case "$plan" in starter|business|enterprise) ;; *) fail "--plan=starter, business ou enterprise." ;; esac
  # The team the company starts with (src/agent/team-templates.js).
  template=$(option modele "$@")
  case "$template" in fabricant|commerce|restaurant|services|agence) ;; *) fail "--modele=fabricant, commerce, restaurant, services ou agence (l'équipe d'agents de départ)." ;; esac
  # The companies' addresses are <slug>.<TENANT_BASE_DOMAIN> when the platform
  # has a domain name of its own (scripts/change-domain.sh), else under H-KIDS'.
  main_domain=$(env_value "$MAIN_ENV" TENANT_BASE_DOMAIN)
  main_domain=${main_domain:-$(env_value "$MAIN_ENV" DOMAIN)}
  domain=$(option domain "$@")
  domain=${domain:-$slug.$main_domain}

  # With a managed instance named in deploy/managed-db.env, the company's database is
  # made there, before anything is written: a refusal leaves nothing behind.
  managed_url=""
  if [ -n "$(env_value "$MANAGED_ENV" MANAGED_DB_HOST)" ]; then
    create_managed_database "$slug"
  fi

  mkdir -p "$TENANTS/$slug"
  {
    echo "# Entreprise cliente « $name », créée le $(date +%Y-%m-%d) par scripts/tenant.sh."
    echo "TENANT=$slug"
    echo "DOMAIN=$domain"
    if [ -n "$managed_url" ]; then
      echo "DATABASE_URL=$managed_url"
    else
      echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    fi
    echo "HKIDS_COMPANY_ID=$slug"
    echo "HKIDS_PLAN=$plan"
    for pair in plan-label:HKIDS_PLAN_LABEL max-users:HKIDS_PLAN_MAX_USERS max-agents:HKIDS_PLAN_MAX_AGENTS ai-budget:HKIDS_PLAN_AI_BUDGET_USD modules:HKIDS_PLAN_MODULES storage-mb:HKIDS_PLAN_STORAGE_MB; do
      value=$(option "${pair%%:*}" "$@")
      [ -z "$value" ] || echo "${pair#*:}=$(quoted "$value")"
    done
    # The key that seals the authenticator secrets in the database of this
    # company. Lost, each person sets their app up again: keep it with the backups.
    echo "TWO_FACTOR_SECRET_KEY=$(openssl rand -hex 32)"
    echo "HKIDS_TEAM_TEMPLATE=$template"
    echo "COMPANY_NAME=$(quoted "$name")"
    for pair in short-name:COMPANY_SHORT_NAME city:COMPANY_CITY leaders:COMPANY_LEADERS activity:COMPANY_ACTIVITY address:COMPANY_ADDRESS email:COMPANY_EMAIL phone:COMPANY_PHONE legal:COMPANY_LEGAL payment-plans:COMPANY_PAYMENT_PLANS currency:COMPANY_CURRENCY vat-rates:COMPANY_VAT_RATES; do
      value=$(option "${pair%%:*}" "$@")
      [ -z "$value" ] || echo "${pair#*:}=$(quoted "$value")"
    done
    echo "# Le logo imprimé sur les documents (JPEG), à déposer dans le volume de données :"
    echo "# HKIDS_LOGO_PATH=/app/data/logo.jpg"
    echo "# L'IA passe par la clé du service ; le budget mensuel est celui de l'offre."
    echo "# Le portail de la plateforme : sa clé publique et son adresse, comme pour H-KIDS."
    # A company with its own OpenAI key (TENANT_OPENAI_API_KEY in the
    # environment of this command, never on its line): its requests share no
    # OpenAI account with another company, and its cockpit says so.
    for key in OPENAI_API_KEY OPENAI_MODEL OPENAI_REASONING_EFFORT OPENAI_STORE_RESPONSES SESSION_DAYS PORTAL_PUBLIC_KEY PORTAL_URL; do
      value=$(env_value "$MAIN_ENV" "$key")
      if [ "$key" = OPENAI_API_KEY ] && [ -n "${TENANT_OPENAI_API_KEY:-}" ]; then
        echo "OPENAI_API_KEY=$(quoted "$TENANT_OPENAI_API_KEY")"
        echo "OPENAI_KEY_OWNER=company"
        continue
      fi
      [ -z "$value" ] || echo "$key=$value"
    done
  } > "$TENANTS/$slug/.env"

  compose "$slug" up -d
  write_site "$slug"
  reload_caddy
  echo "Entreprise « $name » créée : https://$domain (offre $plan, équipe $template)."
  echo "Créez maintenant le compte de sa direction :"
  echo "  sh scripts/tenant.sh user $slug --id=<identifiant> --email=<e-mail> --name=<nom> --role=leader"
}

user() {
  slug=$1
  shift
  check_slug "$slug"
  # The password is typed at the prompt, inside the company's cockpit: it never
  # goes through a command line or a file.
  compose "$slug" exec cockpit node scripts/create-user.mjs "$@"
}

list() {
  for env_file in "$TENANTS"/*/.env; do
    [ -f "$env_file" ] || { echo "Aucune entreprise cliente."; return; }
    slug=$(env_value "$env_file" TENANT)
    state=$(compose "$slug" ps --status running -q cockpit | grep -q . && echo "en marche" || echo "arrêtée")
    database="base à côté"
    if is_managed "$slug"; then
      database="base managée"
    fi
    echo "$slug — $(env_value "$env_file" COMPANY_NAME) — https://$(env_value "$env_file" DOMAIN) — offre $(env_value "$env_file" HKIDS_PLAN) — équipe $(env_value "$env_file" HKIDS_TEAM_TEMPLATE) — $database — $state"
  done
}

# Every running company onto the image just built; a stopped one stays stopped.
upgrade() {
  for env_file in "$TENANTS"/*/.env; do
    [ -f "$env_file" ] || return 0
    slug=$(env_value "$env_file" TENANT)
    if [ -f "$CADDY_SITES/$slug.caddy" ]; then
      compose "$slug" up -d
      # Its address rewritten too, so it follows the proxy's settings.
      write_site "$slug"
      reloaded=yes
      echo "$slug : à jour."
    else
      echo "$slug : arrêtée, laissée telle quelle."
    fi
  done
  if [ "${reloaded:-}" = yes ]; then
    reload_caddy >/dev/null 2>&1 || echo "Caddy non rechargé : lancez « docker compose restart caddy » dans deploy/."
  fi
}

start() {
  slug=$1
  check_slug "$slug"
  compose "$slug" up -d
  write_site "$slug"
  reload_caddy
  echo "« $slug » relancée : https://$(env_value "$TENANTS/$slug/.env" DOMAIN)."
}

# « recette-2026-12-06_145301 » is an export of recette; « recette-2-2026-… »
# is one of recette-2, never of recette.
is_export_of() {
  printf '%s' "$2" | grep -Eq "^$1-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}([0-9]{2})?(\.tar\.gz)?$"
}

export_data() {
  slug=$1
  check_slug "$slug"
  # To the second: two exports in the same minute (the one a restore makes
  # first, beside the one it restores) never take the same name.
  stamp=$(date +%Y-%m-%d_%H%M%S)
  out="$ROOT/deploy/exports/$slug-$stamp"
  [ ! -e "$out.tar.gz" ] || fail "un export de « $slug » porte déjà ce nom ; relancez dans une seconde."
  mkdir -p "$out"
  if is_managed "$slug"; then
    managed_tenant "$slug" pg_dump --format=custom --no-owner > "$out/base.dump"
  else
    compose "$slug" exec -T company-db pg_dump -U cockpit -d cockpit --format=custom > "$out/base.dump"
  fi
  compose "$slug" exec -T cockpit tar -czf - -C /app/assets/documents generated > "$out/documents.tar.gz"
  compose "$slug" exec -T cockpit tar -czf - -C /app data > "$out/data.tar.gz"
  compose "$slug" exec -T cockpit tar -czf - -C /app archive > "$out/archive.tar.gz"
  tar -czf "$out.tar.gz" -C "$ROOT/deploy/exports" "$slug-$stamp"
  rm -rf "$out"
  echo "Export complet : $out.tar.gz ($(du -sh "$out.tar.gz" | cut -f1))."
}

stop() {
  slug=$1
  check_slug "$slug"
  rm -f "$CADDY_SITES/$slug.caddy"
  reload_caddy
  compose "$slug" stop
  echo "« $slug » arrêtée ; ses données sont gardées (relancer : sh scripts/tenant.sh start $slug)."
}

# Read only while the subscription is unpaid: the company still signs in, reads
# and exports everything; it changes nothing until resumed.
set_suspended() {
  slug=$1
  check_slug "$slug"
  env_file="$TENANTS/$slug/.env"
  [ -f "$env_file" ] || fail "aucune entreprise « $slug »."
  grep -v '^HKIDS_SUSPENDED=' "$env_file" > "$env_file.tmp" || true
  [ "$2" = "on" ] && echo "HKIDS_SUSPENDED=on" >> "$env_file.tmp"
  mv "$env_file.tmp" "$env_file"
  compose "$slug" up -d
}

# One company put back as an export of it left it (cahier des charges
# plateforme, section 15: « restauration testée pour une entreprise sans
# modification des autres »): its database, data, documents and archive,
# nothing of another company's. The archive must be that company's, its
# identifier is typed again, and an export of its present state is made first,
# so the restore itself can be undone.
restore_tenant() {
  slug=$1
  shift
  check_slug "$slug"
  from=$(option from "$@")
  [ "$(option confirm "$@")" = "$slug" ] || fail "--confirm=$slug : retapez l'identifiant de l'entreprise à restaurer."
  [ -f "$from" ] || fail "archive introuvable : $from"
  work=$(mktemp -d)
  tar -xzf "$from" -C "$work"
  dir=$(find "$work" -mindepth 1 -maxdepth 1 -type d | head -n 1)
  is_export_of "$slug" "$(basename "${dir:-none}")" || { rm -rf "$work"; fail "cette archive n'est pas un export de « $slug »."; }
  for part in base.dump data.tar.gz documents.tar.gz archive.tar.gz; do
    [ -s "$dir/$part" ] || { rm -rf "$work"; fail "archive incomplète : $part manque."; }
  done
  echo "Export de sécurité de l'état actuel avant la restauration :"
  export_data "$slug"
  compose "$slug" stop cockpit
  if is_managed "$slug"; then
    restore_database() { managed_tenant "$slug" sh -c 'pg_restore -d "$PGDATABASE" --clean --if-exists --no-owner --no-privileges'; }
  else
    restore_database() { compose "$slug" exec -T company-db pg_restore -U cockpit -d cockpit --clean --if-exists --no-owner; }
  fi
  if ! restore_database < "$dir/base.dump"; then
    compose "$slug" up -d
    rm -rf "$work"
    fail "la base n'a pas été restaurée entièrement ; le cockpit est relancé. L'export de sécurité ci-dessus permet de revenir à l'état d'avant."
  fi
  compose "$slug" run --rm --no-deps -T --entrypoint sh cockpit -c 'find /app/data -mindepth 1 -delete && tar -xzf - -C /app' < "$dir/data.tar.gz"
  compose "$slug" run --rm --no-deps -T --entrypoint sh cockpit -c 'find /app/assets/documents/generated -mindepth 1 -delete && tar -xzf - -C /app/assets/documents' < "$dir/documents.tar.gz"
  compose "$slug" run --rm --no-deps -T --entrypoint sh cockpit -c 'find /app/archive -mindepth 1 -delete && tar -xzf - -C /app' < "$dir/archive.tar.gz"
  rm -rf "$work"
  compose "$slug" up -d
  echo "« $slug » restaurée depuis $(basename "$from")."
}

# Another offer for a company (the portal's « Changement d'offre »): the
# limits of its settings are written again and its cockpit restarted; its
# data, its people and its documents stay as they are.
set_plan() {
  slug=$1
  shift
  check_slug "$slug"
  env_file="$TENANTS/$slug/.env"
  [ -f "$env_file" ] || fail "aucune entreprise « $slug »."
  plan=$(option plan "$@")
  case "$plan" in starter|business|enterprise) ;; *) fail "--plan=starter, business ou enterprise." ;; esac
  grep -Ev '^HKIDS_PLAN(_LABEL|_MAX_USERS|_MAX_AGENTS|_AI_BUDGET_USD|_MODULES|_STORAGE_MB)?=' "$env_file" > "$env_file.tmp" || true
  {
    echo "HKIDS_PLAN=$plan"
    for pair in plan-label:HKIDS_PLAN_LABEL max-users:HKIDS_PLAN_MAX_USERS max-agents:HKIDS_PLAN_MAX_AGENTS ai-budget:HKIDS_PLAN_AI_BUDGET_USD modules:HKIDS_PLAN_MODULES storage-mb:HKIDS_PLAN_STORAGE_MB; do
      value=$(option "${pair%%:*}" "$@")
      [ -z "$value" ] || echo "${pair#*:}=$(quoted "$value")"
    done
  } >> "$env_file.tmp"
  mv "$env_file.tmp" "$env_file"
  compose "$slug" up -d
}

# A company deleted for good (CDC section 11: « suppression encadrée »).
# Three locks: the company is stopped, an export of less than 7 days is in
# deploy/exports (made while it ran, and handed to the company: its books and
# documents are its own, and the law n° 9-88 has it keep its accounting
# records ten years), and its identifier is typed again. Its cockpit, its
# database, its files and its settings go; the export stays, and the deletion
# is written in deploy/tenants-supprimees.log.
delete_tenant() {
  slug=$1
  shift
  check_slug "$slug"
  env_file="$TENANTS/$slug/.env"
  [ -f "$env_file" ] || fail "aucune entreprise « $slug »."
  [ "$(option confirm "$@")" = "$slug" ] || fail "suppression définitive de « $slug » : relancez avec --confirm=$slug."
  [ ! -f "$CADDY_SITES/$slug.caddy" ] || fail "arrêtez d'abord l'entreprise : sh scripts/tenant.sh stop $slug."
  latest=$(find "$ROOT/deploy/exports" -maxdepth 1 -name "$slug-*.tar.gz" -mtime -7 2>/dev/null | while read -r file; do is_export_of "$slug" "$(basename "$file")" && echo "$file"; done | sort | tail -n 1)
  [ -n "$latest" ] || fail "aucun export de « $slug » de moins de 7 jours : relancez-la (start), exportez (export), remettez l'archive à l'entreprise, arrêtez-la (stop), puis supprimez."
  name=$(env_value "$env_file" COMPANY_NAME)
  managed=no
  if is_managed "$slug"; then
    managed=yes
  fi
  compose "$slug" down --volumes --remove-orphans
  # Its database and its account on the managed instance go with it.
  if [ "$managed" = yes ]; then
    drop_managed_database "$slug"
  fi
  rm -rf "${TENANTS:?}/$slug"
  echo "$(date -u +%Y-%m-%dT%H:%MZ) $slug « $name » supprimée — export gardé : $(basename "$latest")" >> "$ROOT/deploy/tenants-supprimees.log"
  echo "« $slug » supprimée : cockpit, base, fichiers et réglages effacés."
  echo "L'export reste dans $latest ; effacez-le une fois remis à l'entreprise."
}

command=${1:-}
[ $# -gt 0 ] && shift
case "$command" in
  create) [ $# -gt 0 ] || fail "identifiant manquant."; create "$@" ;;
  user) [ $# -gt 0 ] || fail "identifiant manquant."; user "$@" ;;
  list) list ;;
  upgrade) upgrade ;;
  export) [ $# -gt 0 ] || fail "identifiant manquant."; export_data "$1" ;;
  stop) [ $# -gt 0 ] || fail "identifiant manquant."; stop "$1" ;;
  start) [ $# -gt 0 ] || fail "identifiant manquant."; start "$1" ;;
  suspend) [ $# -gt 0 ] || fail "identifiant manquant."; set_suspended "$1" on; echo "« $1 » suspendue : lecture seule, données gardées (réactiver : sh scripts/tenant.sh resume $1)." ;;
  resume) [ $# -gt 0 ] || fail "identifiant manquant."; set_suspended "$1" off; echo "« $1 » réactivée." ;;
  restore) [ $# -gt 0 ] || fail "identifiant manquant."; restore_tenant "$@" ;;
  plan) [ $# -gt 0 ] || fail "identifiant manquant."; set_plan "$@"; echo "« $1 » : nouvelle offre appliquée, données gardées." ;;
  delete) [ $# -gt 0 ] || fail "identifiant manquant."; delete_tenant "$@" ;;
  *) sed -n '2,30p' "$0"; exit 1 ;;
esac
