#!/usr/bin/env bash
# On the VPS, once: copies the accounts of piano, learn and music into
# auth-estv (same username in several apps: one account opening all of them;
# passwords are kept, the first app listed wins). Apps not running are skipped.
#
#   deploy/import-accounts.sh
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$REPO/data/import-accounts.json"
log() { printf '▸ %s\n' "$*"; }

running() { [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" == true ]]; }

sqlite_users() { # sqlite_users <container> <db path> <app>
  docker exec "$1" node -e "
    const Database = require('better-sqlite3');
    const db = new Database('$2', { readonly: true, fileMustExist: true });
    const rows = db.prepare('SELECT username, display_name, password_hash, is_admin FROM users WHERE disabled = 0 ORDER BY id').all();
    console.log(JSON.stringify(rows.map((r) => ({ ...r, is_admin: !!r.is_admin, app: '$3' }))));
  "
}

parts=()
if running piano-backend-estv; then log 'piano…'; parts+=("$(sqlite_users piano-backend-estv /app/data/piano.db piano)"); fi
if running learn-backend-estv; then log 'learn…'; parts+=("$(sqlite_users learn-backend-estv /app/data/learn.db learn)"); fi
if running music-db-estv; then
  log 'music…'
  parts+=("$(docker exec music-db-estv psql -U music -d music -Atc \
    "SELECT COALESCE(json_agg(json_build_object('username', username, 'display_name', display_name, 'password_hash', password_hash, 'is_admin', is_admin, 'app', 'music') ORDER BY id), '[]') FROM users WHERE NOT disabled")")
fi
(( ${#parts[@]} )) || { echo 'Aucune app à importer ne tourne.' >&2; exit 1; }

mkdir -p "$REPO/data"
printf '%s\n' "${parts[@]}" | docker exec -i auth-backend-estv node -e "
  let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => {
    const all = s.trim().split('\n').flatMap((l) => JSON.parse(l));
    require('fs').writeFileSync('/app/data/import-accounts.json', JSON.stringify(all));
    console.log(all.length + ' compte(s) lus');
  });
"
docker exec auth-backend-estv node dist/scripts/users.js import /app/data/import-accounts.json
docker exec auth-backend-estv rm -f /app/data/import-accounts.json
docker exec auth-backend-estv node dist/scripts/users.js list
log "Fait. $OUT supprimé."
