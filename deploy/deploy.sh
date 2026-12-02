#!/usr/bin/env bash
# Deploys one tested commit of main on the VPS.
#
#   By GitHub Actions: forced command of the deploy SSH key (the commit is the
#   command asked for, nothing else can be run). See docs/DEPLOY.md.
#   By hand: deploy/deploy.sh [commit]   (default: latest main)
#
# Build → save the data → switch → check that /health answers the new commit.
# Any failure puts the previous version back.
#
# Same file in every estv project: edit it in vps-manager-estv/templates, then
# run sync-templates.sh. What is specific to this project: deploy/project.sh.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KEEP_BACKUPS=10

log() { printf '▸ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
# Never the dev override, even if one is lying around.
compose() { docker compose -f "$REPO/docker-compose.yml" --project-directory "$REPO" "$@"; }

# Saves data/ (without its own backups) to backups/, keeps the last ones.
# The default before_switch; a project can call it from its own.
backup_data() {
  local label="$1"
  [[ -d "$REPO/data" ]] || { log 'Pas de dossier data/ : rien à sauvegarder.'; return 0; }
  mkdir -p "$REPO/backups"
  local file="$REPO/backups/$NAME-$(date +%Y-%m-%dT%H-%M-%S)-$label.tar.gz"
  tar -czf "$file" -C "$REPO" --exclude='data/backups' data
  log "Données sauvegardées : backups/$(basename "$file")"
  # shellcheck disable=SC2012
  ls -1t "$REPO/backups/$NAME-"*.tar.gz 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f
}

before_switch() { backup_data "$1"; }
# After a successful switch (logs worth showing); a failure here is ignored.
after_switch() { :; }

# shellcheck source=/dev/null
source "$REPO/deploy/project.sh"
: "${NAME:?deploy/project.sh: NAME manque}" "${HEALTH_SERVICE:?deploy/project.sh: HEALTH_SERVICE manque}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1/health}"
(( ${#SERVICES[@]} )) || die 'deploy/project.sh : SERVICES est vide.'

# /health, from inside the container that serves visitors; or, for an image
# without wget (FROM scratch), from a throwaway container on HEALTH_NETWORK.
health_get() {
  if [[ -n "${HEALTH_NETWORK:-}" ]]; then
    docker run --rm --network "$HEALTH_NETWORK" busybox:stable wget -qO- "$HEALTH_URL" 2>/dev/null
  else
    compose exec -T "$HEALTH_SERVICE" wget -qO- "$HEALTH_URL" 2>/dev/null
  fi
}

# Version answered by /health.
served_commit() {
  health_get | sed -n 's/.*"commit" *: *"\([0-9a-z]*\)".*/\1/p'
}

start() {
  export APP_COMMIT="$1"
  local last="${SERVICES[-1]}"
  if (( ${#SERVICES[@]} > 1 )); then
    compose up -d --no-build --wait --wait-timeout 180 "${SERVICES[@]:0:${#SERVICES[@]}-1}"
  fi
  # Recreated even if unchanged: nginx resolves the backend's address when it starts.
  compose up -d --no-build --force-recreate --no-deps "$last"
}

wait_for() {
  local want="$1" i
  for ((i = 0; i < 45; i++)); do
    [[ "$(served_commit || true)" == "$want" ]] && return 0
    sleep 2
  done
  return 1
}

# Commits from before /health told its version answer without one.
wait_healthy() {
  local i
  for ((i = 0; i < 30; i++)); do
    health_get >/dev/null && return 0
    sleep 2
  done
  return 1
}

container_of() { compose ps -a -q "$1" 2>/dev/null | head -n1; }

# Called by the EXIT trap of apply.
# shellcheck disable=SC2329
rollback() {
  local status=$?
  trap - EXIT
  set +e
  [[ "$status" -eq 0 ]] && exit 0
  printf '✗ Échec : retour à la version précédente (%s)\n' "${PREVIOUS:0:7}" >&2
  git -C "$REPO" reset --keep --quiet "$PREVIOUS"
  local s
  for s in "${SERVICES[@]}"; do
    [[ -n "${OLD_IMAGE[$s]:-}" && -n "${OLD_NAME[$s]:-}" ]] && docker tag "${OLD_IMAGE[$s]}" "${OLD_NAME[$s]}"
  done
  if [[ "$SWITCHED" -eq 1 ]]; then
    start "$PREVIOUS"
    if wait_healthy; then
      log 'La version précédente répond de nouveau.'
    else
      printf '✗ La version précédente ne répond pas non plus : à regarder à la main.\n' >&2
    fi
  else
    log "Le site n'a pas été touché."
  fi
  exit 1
}

apply() {
  PREVIOUS="$1"
  local target="$2" s c
  SWITCHED=0
  declare -gA OLD_IMAGE=() OLD_NAME=()
  for s in "${SERVICES[@]}"; do
    c="$(container_of "$s")"
    [[ -n "$c" ]] || continue
    OLD_IMAGE[$s]="$(docker inspect -f '{{.Image}}' "$c" 2>/dev/null || true)"
    OLD_NAME[$s]="$(docker inspect -f '{{.Config.Image}}' "$c" 2>/dev/null || true)"
  done
  trap rollback EXIT
  export APP_COMMIT="$target"

  log 'Construction des images…'
  compose build --quiet
  compose pull --quiet --ignore-buildable 2>/dev/null || true

  log 'Sauvegarde…'
  before_switch "${target:0:7}"

  log 'Bascule…'
  SWITCHED=1
  start "$target"
  wait_for "$target" || die 'La nouvelle version ne répond pas.'

  trap - EXIT
  after_switch "${target:0:7}" || true
  # The replaced images, if nothing else uses them.
  for s in "${SERVICES[@]}"; do
    [[ -n "${OLD_IMAGE[$s]:-}" ]] && docker image rm "${OLD_IMAGE[$s]}" >/dev/null 2>&1 || true
  done
  log "En ligne : ${target:0:7}"
}

main() {
  cd "$REPO"
  if [[ "${1:-}" == --apply ]]; then
    apply "$2" "$3"
    return
  fi

  exec 9>"${TMPDIR:-/tmp}/$NAME-deploy.lock"
  flock -w 1200 9 || die 'Un autre déploiement est en cours.'

  local asked="${SSH_ORIGINAL_COMMAND:-${1:-}}"
  [[ -z "$asked" || "$asked" =~ ^[0-9a-f]{40}$ ]] || die 'Commande refusée : un commit est attendu.'
  [[ "$(git branch --show-current)" == main ]] || die "Le dépôt du VPS n'est pas sur main."
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "Des fichiers suivis ont été modifiés sur le VPS : rien n'est écrasé, à régler à la main (git status)."

  git fetch --quiet origin main
  local target previous
  target="${asked:-$(git rev-parse FETCH_HEAD)}"
  previous="$(git rev-parse HEAD)"
  git merge-base --is-ancestor "$target" FETCH_HEAD 2>/dev/null || die "Le commit ${target:0:7} n'est pas sur main."
  git merge-base --is-ancestor "$previous" FETCH_HEAD || die 'Le VPS a des commits absents de GitHub : à régler à la main.'
  if [[ "$target" != "$previous" ]] && git merge-base --is-ancestor "$target" "$previous"; then
    log "Une version plus récente est déjà en place (${previous:0:7})."
    return
  fi

  log "${previous:0:7} → ${target:0:7} : $(git log -1 --format=%s "$target")"
  git reset --keep --quiet "$target"
  # The new version's own script finishes the job.
  exec "$REPO/deploy/deploy.sh" --apply "$previous" "$target"
}

main "$@"; exit
