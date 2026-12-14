#!/bin/sh
# The creation service of the platform: on the server, outside the portal, it
# reads the portal's queue and runs scripts/tenant.sh for each job (create a
# company's cockpit, suspend it, resume it). The portal, open to the internet,
# never touches Docker; this service, run by the server's account, does.
#
# Every minute from cron, from /opt/hkids:
#
#   * * * * * cd /opt/hkids && sh scripts/provision.sh >> deploy/provision.log 2>&1
#
# One run at a time (flock). Each run first moves the subscriptions on (trials
# over, grace days past), then takes up to five jobs. A job that fails is noted
# in the portal with the end of its message (npm run platform:provision -- jobs
# --status=failed); once its cause is fixed (for a creation stopped half-way:
# docker compose -p tenant-<slug> down -v, then rm -rf deploy/tenants/<slug>
# and deploy/tenants-caddy/<slug>.caddy), it goes back in the queue with
#   docker compose exec portal npm run platform:provision -- requeue <slug>
set -eu
umask 077

ROOT=$(pwd)
[ -f "$ROOT/deploy/docker-compose.yml" ] && [ -f "$ROOT/scripts/tenant.sh" ] || {
  echo "Erreur : lancer depuis /opt/hkids." >&2
  exit 1
}

exec 9> "$ROOT/deploy/.provision.lock"
flock -n 9 || exit 0

stamp() { date -u +%Y-%m-%dT%H:%MZ; }
portal() {
  (cd "$ROOT/deploy" && docker compose exec -T portal node scripts/platform-provision.mjs "$@")
}

# No portal running (a deployment under way): nothing to read this minute.
(cd "$ROOT/deploy" && docker compose ps --status running -q portal | grep -q .) || exit 0

portal sweep | sed "s/^/$(stamp) /"

count=0
while [ "$count" -lt 5 ]; do
  count=$((count + 1))
  job_file=$(mktemp)
  log_file=$(mktemp)
  if ! portal claim > "$job_file" 2> "$log_file"; then
    echo "$(stamp) lecture de la file impossible : $(tail -n 3 "$log_file" | tr '\n' ' ')"
    rm -f "$job_file" "$log_file"
    break
  fi
  if [ ! -s "$job_file" ]; then
    rm -f "$job_file" "$log_file"
    break
  fi
  job=$(tr '\0' '\n' < "$job_file" | sed -n 1p)
  kind=$(tr '\0' '\n' < "$job_file" | sed -n 2p)
  slug=$(tr '\0' '\n' < "$job_file" | sed -n 3p)
  echo "$(stamp) travail $job : $kind $slug"
  # The arguments go to tenant.sh one by one, as the portal wrote them, never
  # through a shell: a company's name cannot become a command.
  if tail -z -n +2 "$job_file" | xargs -0 sh "$ROOT/scripts/tenant.sh" > "$log_file" 2>&1; then
    if [ "$kind" = create ]; then
      # The address tenant.sh gave the company, read where it wrote it.
      domain=$(grep -E '^DOMAIN=' "$ROOT/deploy/tenants/$slug/.env" | head -n 1 | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")
      portal done "$job" "--url=https://$domain"
    else
      portal done "$job"
    fi
  else
    reason=$(tail -n 3 "$log_file" | tr '\n' ' ' | cut -c1-400)
    echo "$(stamp) travail $job en échec : $reason"
    portal fail "$job" "--reason=$reason"
  fi
  rm -f "$job_file" "$log_file"
done
