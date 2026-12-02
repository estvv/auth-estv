#!/usr/bin/env bash
# On the VPS, once: moves the accounts of piano, learn and music into
# auth-estv, in two steps.
#
#   deploy/migrate-accounts.sh plan     writes ~/estv-accounts.tsv: every account of
#                                       every app, and the estv account it becomes
#   (edit the last column of ~/estv-accounts.tsv)
#   deploy/migrate-accounts.sh apply    backs the apps up, renames in the apps
#                                       where needed, creates the estv accounts
#
# Same estv account on several lines = one person: one account opening all
# those apps. Its password is the one of the FIRST of those lines (reorder the
# lines to choose; anyone can change it later on auth.estv.fr).
# A different name in the last column renames the account in that app too, so
# the app finds its data under the new name.
# notes, todo, bookmarks, calendar and news have no accounts: an admin opens them.
#
# Safe to run again: what is already done is left as is.
set -euo pipefail

FILE="${ACCOUNTS_FILE:-$HOME/estv-accounts.tsv}"
AUTH="${AUTH_CONTAINER:-auth-backend-estv}"
BACKUPS="${BACKUPS_DIR:-$HOME/estv-accounts-backups}"
log() { printf '▸ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
running() { [[ "$(docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null)" == running ]]; }

running "$AUTH" || die "auth-estv ne tourne pas ($AUTH) : déploie-le d'abord."

# App | container | database file (SQLite) — music is PostgreSQL, apart.
SQLITE_APPS=(piano learn)
declare -A SQLITE_CONTAINER=([piano]="${PIANO_CONTAINER:-piano-backend-estv}" [learn]="${LEARN_CONTAINER:-learn-backend-estv}")
declare -A SQLITE_DB=([piano]=/app/data/piano.db [learn]=/app/data/learn.db)
MUSIC_DB="${MUSIC_DB_CONTAINER:-music-db-estv}"

# One JSON line per app: [{ app, username, display_name, password_hash, is_admin }]
export_accounts() {
  local app
  for app in "${SQLITE_APPS[@]}"; do
    running "${SQLITE_CONTAINER[$app]}" || { log "$app ne tourne pas : ignoré." >&2; continue; }
    docker exec "${SQLITE_CONTAINER[$app]}" node -e "
      const Database = require('better-sqlite3');
      const db = new Database('${SQLITE_DB[$app]}', { readonly: true, fileMustExist: true });
      const rows = db.prepare('SELECT username, display_name, password_hash, is_admin FROM users WHERE disabled = 0 ORDER BY id').all();
      console.log(JSON.stringify(rows.map((r) => ({ app: '$app', ...r, is_admin: !!r.is_admin }))));
    "
  done
  if running "$MUSIC_DB"; then
    docker exec "$MUSIC_DB" psql -U music -d music -Atc \
      "SELECT COALESCE(json_agg(json_build_object('app', 'music', 'username', username, 'display_name', display_name,
        'password_hash', password_hash, 'is_admin', is_admin) ORDER BY id), '[]') FROM users WHERE NOT disabled"
  else
    log "music ne tourne pas : ignoré." >&2
  fi
}

# The decisions are worked out by node inside the auth container (no jq
# needed on the VPS): stdin = the exports, then a line ---, then the file.
decide() { # decide plan|apply
  docker exec -i "$AUTH" node -e '
    const mode = process.argv[1];
    let input = ""; process.stdin.on("data", (d) => (input += d)).on("end", () => {
      const [exports, file = ""] = input.split("\n---\n");
      const accounts = exports.trim().split("\n").filter(Boolean).flatMap((l) => JSON.parse(l));
      const valid = /^[a-zA-Z0-9_.-]{2,32}$/;
      if (mode === "plan") {
        const out = ["# app\tusername\tdisplay_name\tadmin\testv_account   <- edit this column (same name = same person)"];
        for (const a of accounts) out.push([a.app, a.username, (a.display_name || "").replace(/\t/g, " "), a.is_admin ? "yes" : "no", a.username].join("\t"));
        console.log(out.join("\n"));
        return;
      }
      const rows = file.split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
        const [app, username, , , target] = l.split("\t").map((c) => (c ?? "").trim());
        return { app, username, target: target || username };
      });
      const errors = [];
      const find = (app, name) => accounts.find((a) => a.app === app && a.username.toLowerCase() === name.toLowerCase());
      const plan = [];
      for (const r of rows) {
        if (!valid.test(r.target)) { errors.push(`${r.app}/${r.username} : « ${r.target} » n’est pas un identifiant valide (2 à 32 lettres, chiffres, . _ -)`); continue; }
        const now = find(r.app, r.username) ?? find(r.app, r.target);
        if (!now) { errors.push(`${r.app}/${r.username} : introuvable dans l’app`); continue; }
        plan.push({ ...r, account: now });
      }
      // Inside one app, two accounts cannot become the same name.
      const seen = new Map();
      for (const p of plan) {
        const key = `${p.app}:${p.target.toLowerCase()}`;
        if (seen.has(key) && seen.get(key) !== p.account.username) errors.push(`${p.app} : « ${seen.get(key)} » et « ${p.account.username} » deviendraient tous les deux « ${p.target} »`);
        seen.set(key, p.account.username);
        const other = find(p.app, p.target);
        if (other && other !== p.account && !plan.some((q) => q.account === other)) errors.push(`${p.app} : « ${p.target} » existe déjà (un autre compte), il faut aussi le lister`);
      }
      const renames = plan.filter((p) => p.account.username.toLowerCase() !== p.target.toLowerCase())
        .map((p) => ({ app: p.app, from: p.account.username, to: p.target }));
      const imports = plan.map((p) => ({ app: p.app, username: p.target, display_name: p.account.display_name, password_hash: p.account.password_hash, is_admin: p.account.is_admin }));
      console.log(JSON.stringify({ errors, renames, imports }));
    });
  ' "$1"
}

# copy_sqlite <container> <database> <destination on the host>: a consistent
# copy, even while in use. Written next to the database (a mounted folder:
# docker cp cannot read /tmp, a tmpfs in the read-only containers).
copy_sqlite() {
  local c=$1 db=$2 dest=$3 tmp
  tmp="$(dirname "$db")/.migrate-backup.db"
  docker exec "$c" node -e "
    const Database = require('better-sqlite3');
    const db = new Database('$db', { fileMustExist: true });
    db.backup('$tmp').then(() => db.close(), (e) => { console.error(e.message); process.exit(1); });
  "
  docker cp "$c:$tmp" "$dest"
  docker exec "$c" rm -f "$tmp"
}

backup_apps() {
  local stamp app
  stamp="$(date +%Y-%m-%dT%H-%M-%S)"
  mkdir -p "$BACKUPS"
  for app in "${SQLITE_APPS[@]}"; do
    running "${SQLITE_CONTAINER[$app]}" || continue
    copy_sqlite "${SQLITE_CONTAINER[$app]}" "${SQLITE_DB[$app]}" "$BACKUPS/$app-$stamp.db"
  done
  if running "$MUSIC_DB"; then
    docker exec "$MUSIC_DB" pg_dump -U music -d music --no-owner | gzip > "$BACKUPS/music-$stamp.sql.gz"
  fi
  copy_sqlite "$AUTH" /app/data/auth.db "$BACKUPS/auth-$stamp.db"
  log "Sauvegardes : $BACKUPS/*-$stamp.*"
}

rename_in_app() { # rename_in_app <app> <from> <to>
  local app=$1 from=$2 to=$3
  if [[ "$app" == music ]]; then
    docker exec "$MUSIC_DB" psql -q -v ON_ERROR_STOP=1 -U music -d music \
      -c "UPDATE users SET username = '$to' WHERE lower(username) = lower('$from')"
  else
    docker exec "${SQLITE_CONTAINER[$app]}" node -e "
      const Database = require('better-sqlite3');
      const db = new Database('${SQLITE_DB[$app]}', { fileMustExist: true });
      db.prepare('UPDATE users SET username = ? WHERE lower(username) = lower(?)').run('$to', '$from');
      db.close();
    "
  fi
  log "$app : « $from » → « $to »"
}

case "${1:-}" in
  plan)
    if [[ -f "$FILE" ]]; then
      read -r -p "$FILE existe déjà : le remplacer ? [oui/N] " reply
      [[ "$reply" == oui ]] || exit 1
    fi
    { export_accounts; printf -- '---\n'; } | decide plan > "$FILE"
    log "$(grep -vc '^#' "$FILE") compte(s) écrits dans $FILE"
    column -t -s $'\t' "$FILE" 2>/dev/null || cat "$FILE"
    echo
    echo "Modifie la dernière colonne (même nom = même personne, nom différent = renommé), puis :"
    echo "  $0 apply"
    ;;
  apply)
    [[ -f "$FILE" ]] || die "Pas de $FILE : lance d'abord « $0 plan »."
    decision="$({ export_accounts; printf -- '---\n'; cat "$FILE"; } | decide apply)"
    errors="$(printf '%s' "$decision" | docker exec -i "$AUTH" node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).errors.join("\n")))')"
    [[ -z "$errors" ]] || { printf '✗ %s\n' "$errors" >&2; die "Rien n'a été modifié. Corrige $FILE et relance."; }
    renames="$(printf '%s' "$decision" | docker exec -i "$AUTH" node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>JSON.parse(s).renames.forEach(r=>console.log(`${r.app}\t${r.from}\t${r.to}`)))')"

    echo "Comptes estv qui seront créés ou complétés :"
    printf '%s' "$decision" | docker exec -i "$AUTH" node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
        const by = new Map();
        for (const i of JSON.parse(s).imports) { const k = i.username.toLowerCase(); const v = by.get(k) ?? { name: i.username, apps: [], admin: false }; v.apps.push(i.app); v.admin ||= i.is_admin; by.set(k, v); }
        for (const v of by.values()) console.log(`  ${v.name.padEnd(20)} ${v.admin ? "admin  " : "       "}${v.apps.join(", ")}`);
      });'
    if [[ -n "$renames" ]]; then
      echo "Renommés dans les apps :"
      printf '%s\n' "$renames" | while IFS=$'\t' read -r app from to; do echo "  $app : $from → $to"; done
    fi
    read -r -p "Appliquer ? [oui/N] " reply
    [[ "$reply" == oui ]] || exit 1

    backup_apps
    if [[ -n "$renames" ]]; then
      while IFS=$'\t' read -r app from to; do rename_in_app "$app" "$from" "$to"; done <<< "$renames"
    fi
    printf '%s' "$decision" | docker exec -i "$AUTH" node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>require("fs").writeFileSync("/app/data/import-accounts.json", JSON.stringify(JSON.parse(s).imports)));'
    docker exec "$AUTH" node dist/scripts/users.js import /app/data/import-accounts.json
    docker exec "$AUTH" rm -f /app/data/import-accounts.json
    echo
    docker exec "$AUTH" node dist/scripts/users.js list
    echo
    log "Fait. Les comptes gardent le mot de passe qu'ils avaient (celui de la première ligne pour un compte fusionné)."
    ;;
  *)
    sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
