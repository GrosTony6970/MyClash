#!/usr/bin/env bash
# infra/scripts/rollback.sh
#
# Reverts the last deploy. Reads .last-deploy.json to find the previous
# commit and pre-deploy backup, then:
#   1. Stops containers
#   2. Restores Postgres from the pre-deploy backup
#   3. git reset --hard <previous commit>
#   4. Rebuilds
#   5. Restarts
#   6. Smoke tests
#
# Confirms before any destructive action.

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/log.sh"

ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT_DIR"

# Exports TRAEFIK_BAN_ALLOWLIST + the MW_* middleware prefixes that
# docker-compose.prod.yml interpolates. Compose reads these from this shell,
# not from --env-file, so EVERY script that runs a compose command must source
# it — otherwise compose warns about unset variables and, for the scripts that
# bring the stack up, silently detaches the GeoBlock/Fail2Ban middlewares.
source "$SCRIPT_DIR/lib/traefik-env.sh"

# One owner for data/system-versions.json — see deploy.sh. Sourced HERE, at the
# top, so the function survives the `git reset --hard` further down: after the
# reset this checkout may predate the lib entirely, and a rollback that cannot
# update the board is precisely the case where the board lies loudest.
source "$SCRIPT_DIR/lib/system-versions.sh"
# The ops agent's key seed, sourced here for the same reason (ruling 885).
source "$SCRIPT_DIR/lib/ops-agent-seed.sh"
# Wait for a running ops-runner job before anything moves (ruling 898).
source "$SCRIPT_DIR/lib/ops-jobs-wait.sh"

case "${1:-}" in
  -h|--help)
    cat <<'EOF'
Usage: infra/scripts/rollback.sh

Revert the last deploy. Reads .last-deploy.json to find the previous commit and
pre-deploy backup, then: stop app services, restore Postgres from that backup,
git reset --hard to the previous commit, rebuild, restart, and smoke-test.
Confirms before any destructive action. Takes no arguments.
EOF
    exit 0
    ;;
esac

LOCK_FILE="$ROOT_DIR/.deploy.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  err "Another deploy/rollback is already running. Lock: $LOCK_FILE"
  exit 1
fi
trap 'rm -f "$LOCK_FILE"' EXIT

# An ops-runner job that started before the lock (a backup, a restore) would run beside the
# rollback's stop, reset and rebuild: wait for it (ruling 898).
mc_wait_for_ops_jobs

# ── Read last deploy metadata ────────────────────────────────────
hdr "Reading last deploy metadata"

if [[ ! -f .last-deploy.json ]]; then
  err "No .last-deploy.json found — cannot determine what to roll back to"
  exit 1
fi

require_cmd jq

PREV_COMMIT=$(jq -r '.previousCommit' .last-deploy.json)
DEPLOYED_COMMIT=$(jq -r '.deployedCommit' .last-deploy.json)
BACKUP_FILE=$(jq -r '.backupFile' .last-deploy.json)
DEPLOYED_AT=$(jq -r '.deployedAt' .last-deploy.json)

info "Currently deployed: ${DEPLOYED_COMMIT:0:8} (deployed $DEPLOYED_AT)"
info "Will roll back to:  ${PREV_COMMIT:0:8}"
info "Will restore DB from: $BACKUP_FILE"

if [[ "$BACKUP_FILE" == "none" || ! -f "$BACKUP_FILE" ]]; then
  warn "No pre-deploy backup found. DB will not be restored."
  warn "If migrations ran, you may need to manually intervene."
fi

echo
# Not 0: `pnpm rollback:prod` reads 0 as "rolled back", then checked the unchanged site and said
# "Previous version restored and verified." And 75, a code no command below returns: psql ends with
# 3 when the restore fails halfway (`ROLLBACK_ABORTED` in scripts/rollback.ts).
confirm "Proceed with rollback? This is destructive." || { warn "Aborted. Nothing was changed."; exit 75; }

# ── Load env ─────────────────────────────────────────────────────
set -a
# .env is deploy-time state, never committed — nothing to follow (see .shellcheckrc).
# shellcheck source=/dev/null
source ./.env
set +a
: "${POSTGRES_USER:=supabase_admin}"
: "${POSTGRES_DB:=myclash}"

source "$SCRIPT_DIR/lib/compose.sh"
mc_compose_init
mc_require_cert_mode

# ── Stop every service holding a DB connection (keep db running) ──
# DROP DATABASE fails while ANY session is connected. The Supabase sidecars
# (auth/rest/realtime/storage/meta) keep persistent pools to ${POSTGRES_DB}, so
# they must be stopped too — not just the app tier. The final `up -d` brings
# them back. supabase-studio reaches Postgres only through meta, but is stopped
# with it so the console is not left hammering a dead upstream mid-rollback.
hdr "Stopping services connected to the database"

# `-t 10`: the worker's grace is 5m so a deploy lets its job finish. Here that wait buys nothing
# (ruling 819): this same call stops PostgREST, Storage and GoTrue, the worker's only way to the
# database (it holds no DATABASE_URL), so its job cannot finish its writes; and when a backup
# exists the database is dropped next. Docker's default for the others.
"${COMPOSE[@]}" stop -t 10 \
  api web-public web-staff web-admin worker \
  supabase-auth supabase-rest supabase-realtime supabase-storage \
  supabase-meta supabase-studio
ok "Services stopped"

# ── Restore database ─────────────────────────────────────────────
if [[ "$BACKUP_FILE" != "none" && -f "$BACKUP_FILE" ]]; then
  hdr "Restoring database from $BACKUP_FILE"

  # Drop + recreate cleanly. WITH (FORCE) terminates any straggler backend
  # (PG13+) — belt-and-suspenders now that the connected services are stopped.
  "${COMPOSE[@]}" exec -T db psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
    -c "DROP DATABASE IF EXISTS \"${POSTGRES_DB}\" WITH (FORCE);"
  "${COMPOSE[@]}" exec -T db psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
    -c "CREATE DATABASE \"${POSTGRES_DB}\";"

  # Replay in a single transaction with ON_ERROR_STOP so a truncated or corrupt
  # dump rolls the fresh database back to empty instead of leaving a half-restored,
  # incoherent database reported as "success".
  gunzip -c "$BACKUP_FILE" \
    | "${COMPOSE[@]}" exec -T db \
        psql -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"
  ok "Postgres restored from $BACKUP_FILE"

  # ── Validate schema coherence before declaring success ─────────
  hdr "Validating restored database"
  validate_query() {
    "${COMPOSE[@]}" exec -T db \
      psql -v ON_ERROR_STOP=1 -tAX -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1" \
      | tr -d '[:space:]'
  }
  for schema in public auth storage; do
    if [[ "$(validate_query "SELECT count(*) FROM information_schema.schemata WHERE schema_name='${schema}';")" != "1" ]]; then
      err "Restore validation FAILED: schema '${schema}' missing — restored database is not coherent"
      exit 1
    fi
  done
  PUBLIC_TABLES=$(validate_query "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")
  if [[ "${PUBLIC_TABLES:-0}" -lt 10 ]]; then
    err "Restore validation FAILED: only ${PUBLIC_TABLES:-0} public tables present — restore looks incomplete"
    exit 1
  fi
  ok "Restore validation passed (public tables=${PUBLIC_TABLES})"

  # The restored key rows date from the backup (ruling 885): revoke the keys .env does not hold
  # now, while every service that reads them is stopped, before the stack comes back.
  mc_revoke_stale_ops_agent_keys
fi

# ── Reset git ────────────────────────────────────────────────────
hdr "Resetting code to $PREV_COMMIT"

git reset --hard "$PREV_COMMIT"
ok "Code reset"

# ── Rebuild ──────────────────────────────────────────────────────
hdr "Rebuilding images"

# Compose interpolates GIT_COMMIT from the invoking shell into every image's
# build args and Sentry release. deploy.sh and redeploy.sh both export it; this
# script did not, so rolled-back images were stamped `unknown` and the API's
# fallback commit — the one shown when the manifest is unreadable — was blank.
export GIT_COMMIT="$PREV_COMMIT"

"${COMPOSE[@]}" build
ok "Images built"

# ── Restart ──────────────────────────────────────────────────────
hdr "Starting stack"

"${COMPOSE[@]}" up -d
ok "Stack started"

# ── Smoke test ───────────────────────────────────────────────────
hdr "Smoke test"

sleep 5
if curl -fsSL "https://api.${DOMAIN}/health" >/dev/null 2>&1; then
  ok "API /health reachable"
else
  warn "API /health not reachable yet (containers may still be starting)"
fi

# The restored key rows date from the backup: a key revoked since is live again until the seed
# runs (ruling 885). A rollback without a database backup left the keys as they were.
if [[ "$BACKUP_FILE" != "none" && -f "$BACKUP_FILE" ]]; then
  mc_reseed_ops_agent_after_restore
fi

# ── Record rollback metadata ─────────────────────────────────────
ROLLED_BACK_AT="$(mc_now_utc)"

mv .last-deploy.json ".last-deploy.json.rolled-back-$(date -u +"%Y%m%dT%H%M%SZ")"

cat > .last-deploy.json <<EOF
{
  "previousCommit": "$DEPLOYED_COMMIT",
  "deployedCommit": "$PREV_COMMIT",
  "deployedAt": "$ROLLED_BACK_AT",
  "deployedBy": "${SUDO_USER:-${USER:-unknown}}",
  "backupFile": "none",
  "isRollback": true
}
EOF

# The admin board reads the manifest, not this file. Without the line below a
# rollback left it naming the commit we just rolled back FROM — the one answer to
# "what is running?" that is worse than "unknown". Non-fatal: the rollback itself
# has already succeeded and must not be reported as failed over its own bookkeeping.
mc_write_system_versions_manifest \
  rollback \
  "$DEPLOYED_COMMIT" \
  "$PREV_COMMIT" \
  "$ROLLED_BACK_AT" \
  "${SUDO_USER:-${USER:-unknown}}" \
  none ||
  warn "Could not refresh data/system-versions.json — the admin board will still name ${DEPLOYED_COMMIT:0:8}."

hdr "Rollback complete"
echo
ok "Rolled back to ${PREV_COMMIT:0:8}"
if [[ "$BACKUP_FILE" != "none" && -f "$BACKUP_FILE" ]]; then
  warn_deletions_returned "$BACKUP_FILE"
fi
echo "  Status: infra/scripts/status.sh"
