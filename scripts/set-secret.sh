#!/bin/sh
# One setting of the server, typed by the person and written in deploy/.env
# without an editor: a password, a key, a name. What is typed is not shown and
# is never printed, so nothing of it is left on the screen or in a message.
#
#   sh scripts/set-secret.sh PORTAL_SMTP_PASSWORD
#   sh scripts/set-secret.sh --visible PORTAL_SMTP_FROM_NAME
#   sh scripts/set-secret.sh --file=deploy/tenants/recette/.env SMTP_PASSWORD
#
#   --visible   shows what is typed (a name, an address: not a secret)
#   --file      another settings file than deploy/.env
#
# The line NAME=… is replaced where it is, or added at the end; the value is
# written between apostrophes, read as it is by Docker Compose and by the
# shell. A copy of the file is kept beside it (.env.avant-<date>). The
# containers read the file when they start: start again the one concerned.
set -eu
umask 077

FILE="deploy/.env"
VISIBLE=0
NAME=""
for argument in "$@"; do
  case "$argument" in
    --visible) VISIBLE=1 ;;
    --file=*) FILE="${argument#--file=}" ;;
    -*) echo "Option inconnue : $argument" >&2; exit 2 ;;
    *) NAME="$argument" ;;
  esac
done

case "$NAME" in
  ""|*[!A-Z0-9_]*|[0-9]*)
    echo "Usage : sh scripts/set-secret.sh [--visible] [--file=chemin] NOM_DU_REGLAGE" >&2
    exit 2 ;;
esac
if [ ! -f "$FILE" ]; then
  echo "Erreur : $FILE est introuvable. Lancez la commande depuis /opt/hkids." >&2
  exit 1
fi

# Typed at the keyboard without an echo; from a pipe, read as it comes.
if [ -t 0 ]; then
  printf '%s : ' "Valeur de $NAME" >&2
  if [ "$VISIBLE" -eq 0 ]; then
    stty -echo
    trap 'stty echo' EXIT INT TERM
  fi
  IFS= read -r VALUE || true
  if [ "$VISIBLE" -eq 0 ]; then
    stty echo
    trap - EXIT INT TERM
    echo >&2
  fi
else
  IFS= read -r VALUE || true
fi

if [ -z "$VALUE" ]; then
  echo "Erreur : rien n'a été saisi. $FILE n'a pas changé." >&2
  exit 1
fi
case "$VALUE" in
  *"'"*)
    echo "Erreur : la valeur contient une apostrophe, qui ne peut pas être écrite ici. $FILE n'a pas changé." >&2
    exit 1 ;;
esac

BACKUP="$FILE.avant-$(date +%Y-%m-%d_%H%M%S)"
cp -p "$FILE" "$BACKUP"
TMP="$FILE.nouveau.$$"
trap 'rm -f "$TMP"' EXIT

# The value goes through the environment, never through a command line.
NAME="$NAME" VALUE="$VALUE" awk '
  BEGIN { name = ENVIRON["NAME"]; line = name "=\047" ENVIRON["VALUE"] "\047"; done = 0 }
  index($0, name "=") == 1 { if (!done) { print line; done = 1 } next }
  { print }
  END { if (!done) print line }
' "$FILE" > "$TMP"
cat "$TMP" > "$FILE"
rm -f "$TMP"
trap - EXIT

echo "$NAME est enregistré dans $FILE (copie de l'ancien fichier : $BACKUP)."
