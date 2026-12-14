#!/bin/sh
# The platform takes a domain name of its own: the portal, H-KIDS' cockpit and
# every company's cockpit answer at new addresses. Run from /opt/hkids, on the
# new version already built and started (the portal's container must know
# « platform:company move »).
#
#   sh scripts/change-domain.sh --portal=exemple.ma --cockpit=hkids.exemple.ma \
#        --companies=exemple.ma [--check] [--no-dns-check]
#
#   --portal      the portal's address (the public page, sign-up, sign-in)
#   --cockpit     the address of H-KIDS' own cockpit
#   --companies   the companies' cockpits are at <slug>.<this>, those there
#                 already and those created later
#   --check       says what would change and whether the DNS is ready; writes
#                 nothing
#
# Before it: at the registrar, an A record for each new name (« @ » and « * »
# for a whole domain) to this server. The command refuses to go on while a new
# name does not lead to the same server as today's cockpit, since Caddy could
# not obtain its certificate.
#
# What it changes, in this order:
#   1. deploy/.env (DOMAIN, PORTAL_DOMAIN, PORTAL_URL, TENANT_BASE_DOMAIN) and
#      each company's deploy/tenants/<slug>/.env (DOMAIN, PORTAL_URL); a copy
#      of each is kept beside it (.env.avant-<date>). A company created with
#      an address of its own (tenant.sh create --domain=…) keeps it.
#   2. deploy/tenants-caddy/_anciennes-adresses.caddy: the former addresses
#      send their visitors to the new ones, and still take the webhooks
#      (WhatsApp, Meta, Stripe) until those are changed at their providers.
#   3. the portal's database: the address of each company's cockpit.
#   4. the containers start again on the new addresses.
#
# Everyone signs in once more (a session belongs to an address). To go back:
# the same command with the former names.
set -eu
umask 077

ROOT=$(pwd)
MAIN_ENV="$ROOT/deploy/.env"
TENANTS="$ROOT/deploy/tenants"
CADDY_SITES="$ROOT/deploy/tenants-caddy"
FORMER="$CADDY_SITES/_anciennes-adresses.caddy"

fail() {
  echo "Erreur : $*" >&2
  exit 1
}

[ -f "$ROOT/deploy/docker-compose.yml" ] && [ -f "$ROOT/scripts/tenant.sh" ] || fail "lancer depuis /opt/hkids."
[ -f "$MAIN_ENV" ] || fail "deploy/.env introuvable."

option() {
  name=$1
  shift
  for argument in "$@"; do
    case "$argument" in
      --"$name"=*) printf '%s' "${argument#--"$name"=}"; return ;;
    esac
  done
}

flag() {
  name=$1
  shift
  for argument in "$@"; do
    [ "$argument" = "--$name" ] && return 0
  done
  return 1
}

# One value of an .env, without the quotes around it.
env_value() {
  grep -E "^$2=" "$1" 2>/dev/null | head -n 1 | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# A key of an .env takes a new line; the rest of the file stays as it is.
set_env() {
  temporary=$(mktemp "$1.XXXXXX")
  awk -v key="$2" -v line="$3" '
    index($0, key "=") == 1 { if (!done) { print line; done = 1 } next }
    { print }
    END { if (!done) print line }
  ' "$1" > "$temporary"
  mv "$temporary" "$1"
}

is_host() {
  printf '%s' "$1" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$'
}

# The IPv4 address a name leads to; nothing when it leads nowhere.
address_of() {
  getent ahostsv4 "$1" 2>/dev/null | awk '{ print $1; exit }'
}

portal=$(option portal "$@")
cockpit=$(option cockpit "$@")
base=$(option companies "$@")
[ -n "$portal" ] && [ -n "$cockpit" ] && [ -n "$base" ] || { sed -n '2,16p' "$0"; exit 1; }
for host in "$portal" "$cockpit" "$base"; do
  is_host "$host" || fail "« $host » n'est pas un nom de domaine (minuscules, chiffres, tirets et points, sans https://)."
done
[ "$portal" != "$cockpit" ] || fail "le portail et le cockpit ne peuvent pas avoir la même adresse."

old_cockpit=$(env_value "$MAIN_ENV" DOMAIN)
old_portal=$(env_value "$MAIN_ENV" PORTAL_DOMAIN)
old_base=$(env_value "$MAIN_ENV" TENANT_BASE_DOMAIN)
old_base=${old_base:-$old_cockpit}
[ -n "$old_cockpit" ] && [ -n "$old_portal" ] || fail "DOMAIN et PORTAL_DOMAIN manquent dans deploy/.env."

# The plan, one line each: <kind> <slug> <former address> <new address>.
# kind: portal, cockpit, company (moves), own (a company's own address, kept).
plan=$(mktemp)
trap 'rm -f "$plan"' EXIT
echo "portal - $old_portal $portal" >> "$plan"
echo "cockpit hkids $old_cockpit $cockpit" >> "$plan"
for env_file in "$TENANTS"/*/.env; do
  [ -f "$env_file" ] || continue
  slug=$(env_value "$env_file" TENANT)
  current=$(env_value "$env_file" DOMAIN)
  [ -n "$slug" ] && [ -n "$current" ] || fail "$env_file : TENANT ou DOMAIN manque."
  if [ "$current" = "$slug.$old_base" ] || [ "$current" = "$slug.$base" ]; then
    echo "company $slug $current $slug.$base" >> "$plan"
  else
    echo "own $slug $current $current" >> "$plan"
  fi
done

# No two sites at one address.
twice=$(awk '{ print $4 }' "$plan" | sort | uniq -d | head -n 1)
[ -z "$twice" ] || fail "deux sites auraient l'adresse $twice."

echo "Ce qui change :"
while read -r kind slug former new; do
  case "$kind" in
    portal) label="le portail" ;;
    cockpit) label="le cockpit de H-KIDS" ;;
    *) label="$slug" ;;
  esac
  if [ "$former" = "$new" ]; then
    echo "  $label : https://$new (inchangée)"
  else
    echo "  $label : https://$former → https://$new"
  fi
done < "$plan"
echo "  les prochaines entreprises : https://<identifiant>.$base"

changes=$(awk '$3 != $4' "$plan" | wc -l | tr -d ' ')
if [ "$changes" = 0 ] && [ "$old_base" = "$base" ]; then
  echo "Rien à changer : ces adresses sont déjà celles du serveur."
  exit 0
fi

# Each new name must lead here, or Caddy gets no certificate for it and the
# site stays closed. « Here » is where today's cockpit answers.
if flag no-dns-check "$@"; then
  echo "DNS non vérifié (--no-dns-check)."
elif ! command -v getent >/dev/null 2>&1 || [ -z "$(address_of "$old_cockpit")" ]; then
  echo "DNS non vérifié : l'adresse de ce serveur n'a pas pu être lue ($old_cockpit)."
else
  here=$(address_of "$old_cockpit")
  missing=""
  while read -r kind slug former new; do
    [ "$former" != "$new" ] || continue
    found=$(address_of "$new")
    if [ "$found" != "$here" ]; then
      missing="$missing
  $new → ${found:-aucune adresse} (attendu : $here)"
    fi
  done < "$plan"
  [ -z "$missing" ] || fail "le DNS n'est pas prêt :$missing
Créez les enregistrements A chez le registraire, attendez leur diffusion, puis relancez."
  echo "DNS prêt : chaque nouvelle adresse mène à ce serveur ($here)."
fi

if flag check "$@"; then
  echo "Vérification seule (--check) : rien n'a été écrit."
  exit 0
fi

compose_main() {
  (cd "$ROOT/deploy" && docker compose "$@")
}

compose_main ps --status running -q portal | grep -q . || fail "le portail ne tourne pas : cd deploy && docker compose up -d, puis relancez."
compose_main exec -T portal grep -q '"move"' scripts/platform-company.mjs || fail "le portail tourne sur une ancienne version : cd deploy && docker compose build && docker compose up -d, puis relancez."

# No company is created while the addresses change (scripts/provision.sh
# holds the same lock, every minute).
if command -v flock >/dev/null 2>&1; then
  exec 9> "$ROOT/deploy/.provision.lock"
  flock 9
fi

stamp=$(date +%Y-%m-%d_%H%M%S)

# 1. The settings, a copy of each kept beside it.
cp -p "$MAIN_ENV" "$MAIN_ENV.avant-$stamp"
set_env "$MAIN_ENV" DOMAIN "DOMAIN=\"$cockpit\""
set_env "$MAIN_ENV" PORTAL_DOMAIN "PORTAL_DOMAIN=\"$portal\""
set_env "$MAIN_ENV" TENANT_BASE_DOMAIN "TENANT_BASE_DOMAIN=\"$base\""
if [ -n "$(env_value "$MAIN_ENV" PORTAL_URL)" ]; then
  set_env "$MAIN_ENV" PORTAL_URL "PORTAL_URL=\"https://$portal\""
fi
while read -r kind slug former new; do
  case "$kind" in company|own) ;; *) continue ;; esac
  env_file="$TENANTS/$slug/.env"
  cp -p "$env_file" "$env_file.avant-$stamp"
  set_env "$env_file" DOMAIN "DOMAIN=$new"
  if grep -q '^PORTAL_URL=' "$env_file"; then
    set_env "$env_file" PORTAL_URL "PORTAL_URL=https://$portal"
  fi
  # Its site, when it runs: Caddy must start with one site per address.
  if [ -f "$CADDY_SITES/$slug.caddy" ] && [ "$former" != "$new" ]; then
    temporary=$(mktemp "$CADDY_SITES/$slug.XXXXXX")
    awk -v former="$former {" -v new="$new {" '$0 == former { print new; next } { print }' "$CADDY_SITES/$slug.caddy" > "$temporary"
    mv "$temporary" "$CADDY_SITES/$slug.caddy"
  fi
done < "$plan"
echo "Réglages écrits (copies : .env.avant-$stamp)."

# 2. The former addresses: their visitors go to the new ones, the webhooks
# still reach the cockpit they were given for. An address that is one of the
# new ones is left out.
{
  echo "# Écrit par scripts/change-domain.sh le $stamp : les anciennes adresses."
  while read -r kind slug former new; do
    [ "$former" != "$new" ] || continue
    ! awk '{ print $4 }' "$plan" | grep -qxF "$former" || continue
    case "$kind" in
      portal)
        echo "$former {"
        echo "	redir https://$new{uri}"
        echo "}"
        ;;
      cockpit|company)
        upstream="app:3000"
        [ "$kind" = cockpit ] || upstream="$slug-app:3000"
        # A stopped company has no cockpit to hand a webhook to.
        if [ "$kind" = company ] && [ ! -f "$CADDY_SITES/$slug.caddy" ]; then
          echo "$former {"
          echo "	redir https://$new{uri}"
          echo "}"
          continue
        fi
        echo "$former {"
        echo "	import cockpit"
        echo "	@hooks path /webhooks/*"
        echo "	handle @hooks {"
        echo "		reverse_proxy $upstream"
        echo "	}"
        echo "	handle {"
        echo "		redir https://$new{uri}"
        echo "	}"
        echo "}"
        ;;
    esac
  done < "$plan"
} > "$FORMER.nouveau"
mv "$FORMER.nouveau" "$FORMER"
chmod 644 "$FORMER"

# 3. The portal's own list of cockpits. A company the portal does not know
# (made by hand, never linked) is said and left.
unknown=""
while read -r kind slug former new; do
  case "$kind" in cockpit|company) ;; *) continue ;; esac
  [ "$former" != "$new" ] || continue
  if ! answer=$(compose_main exec -T portal node scripts/platform-company.mjs move "--slug=$slug" "--url=https://$new" 2>&1); then
    unknown="$unknown
  $slug : $(printf '%s' "$answer" | tail -n 1)"
  fi
done < "$plan"
echo "Portail : adresses des cockpits mises à jour."

# 4. Everything starts again on the new addresses: H-KIDS, the portal and
# Caddy, then each running company.
compose_main up -d
sh "$ROOT/scripts/tenant.sh" upgrade

echo
echo "Fait. Les nouvelles adresses (le premier certificat de chacune prend quelques secondes) :"
while read -r kind slug former new; do
  echo "  https://$new"
done < "$plan"
if [ -n "$unknown" ]; then
  echo "Non changé dans le portail :$unknown"
fi
echo "Reste à faire à la main : l'adresse des webhooks (WhatsApp, Meta, Stripe) chez leurs fournisseurs,"
echo "là où une entreprise en a ; les anciennes adresses les reçoivent encore en attendant."
echo "Revenir en arrière : sh scripts/change-domain.sh --portal=$old_portal --cockpit=$old_cockpit --companies=$old_base"
