#!/usr/bin/env bash
# Puts saved data back, on the VPS (what was written since is lost; the
# current data is saved first).
#   deploy/restore.sh            lists the backups
#   deploy/restore.sh <file>     restores one
#
# Same file in every estv project: edit it in vps-manager-estv/templates.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose() { docker compose -f "$REPO/docker-compose.yml" --project-directory "$REPO" "$@"; }
# shellcheck source=/dev/null
source "$REPO/deploy/project.sh"
APP_COMMIT="$(git -C "$REPO" rev-parse HEAD)"
export APP_COMMIT

main() {
  if [[ $# -eq 0 ]]; then
    ls -lht "$REPO/backups" 2>/dev/null || echo "Aucune sauvegarde dans $REPO/backups"
    return
  fi
  local name
  name="$(basename "$1")"
  [[ "$name" =~ ^$NAME-[A-Za-z0-9_-]+\.tar\.gz$ && -f "$REPO/backups/$name" ]] || { echo "Sauvegarde introuvable : $name" >&2; exit 1; }
  read -r -p "Remplacer data/ par $name ? Ce qui a été fait depuis sera perdu. [oui/N] " reply
  [[ "$reply" == oui ]] || exit 1

  local stamp before
  stamp="$(date +%Y-%m-%dT%H-%M-%S)"
  before="$REPO/backups/$NAME-$stamp-avant-restauration.tar.gz"
  compose stop
  [[ -d "$REPO/data" ]] && tar -czf "$before" -C "$REPO" --exclude='data/backups' data && echo "Données actuelles gardées : $(basename "$before")"
  rm -rf "$REPO/data.restore" && mkdir "$REPO/data.restore"
  tar -xzf "$REPO/backups/$name" -C "$REPO/data.restore"
  rm -rf "$REPO/data.old" && { [[ -d "$REPO/data" ]] && mv "$REPO/data" "$REPO/data.old" || true; }
  mv "$REPO/data.restore/data" "$REPO/data" && rmdir "$REPO/data.restore" && rm -rf "$REPO/data.old"
  compose up -d --no-build
  echo "Données restaurées : $name"
}

main "$@"; exit
