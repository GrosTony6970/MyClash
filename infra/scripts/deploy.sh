#!/usr/bin/env bash
# infra/scripts/deploy.sh
#
# Server-side deploy script. Runs ON THE OVH VPS, invoked by SSH from the
# owner's local machine via the cross-platform wrapper at scripts/deploy.ts.
#
# What it does (in order):
#   1. Acquire deploy lock (flock) — only one deploy at a time
#   2. git fetch + reset --hard origin/main, then re-run THIS script from the new
#      checkout (lib/pull-reexec.sh, ruling 400): every later step is the new code
#   3. Validate environment (.env, config files, JSON syntax)
#      (the pad's offline cache follows the commit by itself: see the note below)
#   4. Say what step 3 did to the VAPID keys (web push): made, repaired or kept
#   5. Pre-deploy DB backup (pg_dump → backups/pre-deploy/)
#   6. Record the system version manifest
#   7. docker compose build
#   8. Run pending migrations (FAILS HERE → deploy aborts, old version still up)
#   9. docker compose up -d
#  10. Wait for healthchecks
#  11. Smoke tests
#  12. Record .last-deploy.json, and the manifest again with the end time (ruling 941)
#  13. Start the ops agent's deploy check (rulings 906-908)
#
# This script is modeled on the proven MyFAL deploy.sh pattern. The MyFAL
# logging/validation conventions are preserved verbatim.

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/log.sh"
source "$SCRIPT_DIR/lib/db-running.sh"
# The worker stops on its own before `up -d`, its job in flight finishing (ruling 815).
source "$SCRIPT_DIR/lib/worker-drain.sh"

ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT_DIR"

# Wall clock for the whole run — prerequisites, lock, build, migrations, health
# waits. Reported in the final summary and persisted to .last-deploy.json.
# Exported so the re-run after the pull (MC_PULLED_FROM set) keeps the first run's start.
if [[ -z "${MC_PULLED_FROM:-}" || -z "${MC_DEPLOY_STARTED_AT:-}" ]]; then
  MC_DEPLOY_STARTED_AT=$(date +%s)
fi
export MC_DEPLOY_STARTED_AT
DEPLOY_STARTED_AT="$MC_DEPLOY_STARTED_AT"

# The parser below shifts every argument away; the re-run after the pull needs them.
ORIG_ARGS=("$@")

# Exports TRAEFIK_BAN_ALLOWLIST + the MW_* middleware prefixes that
# docker-compose.prod.yml interpolates. Compose reads these from this shell,
# not from --env-file, so every entrypoint that runs `up` must source it.
source "$SCRIPT_DIR/lib/traefik-env.sh"

# ONE owner for data/system-versions.json, the manifest the api container mounts
# and the admin board reads. Sourced by every entrypoint that changes what is
# running, so none of them can leave the board describing a previous deploy.
source "$SCRIPT_DIR/lib/system-versions.sh"

# Pull, then run the new copy of this script (ruling 400).
source "$SCRIPT_DIR/lib/pull-reexec.sh"
# Wait for a running ops-runner job before the checkout moves (ruling 898).
source "$SCRIPT_DIR/lib/ops-jobs-wait.sh"

# ── Arguments ────────────────────────────────────────────────────
USE_DEV_CERTS=0
SKIP_BACKUP=0
SKIP_MIGRATIONS=0
CREATE_DEMO_ORG=0
CREATE_E2E_SUPER_ADMIN=0
INSTALL_E2E_AI_KEY=0

# Outcome of the super admin bootstrap step, rendered in the credentials box at
# the very end: created | synced | existing | failed | unknown.
SUPER_ADMIN_STATE=unknown

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dev-certs)        USE_DEV_CERTS=1; shift ;;
    --skip-backup)      SKIP_BACKUP=1; shift ;;        # for fast iterating; never in prod
    --skip-migrations)  SKIP_MIGRATIONS=1; shift ;;    # for fast iterating; never in prod
    --create-demo-org)  CREATE_DEMO_ORG=1; shift ;;    # provision the E2E sandbox org from .env.e2e
    --create-e2e-super-admin) CREATE_E2E_SUPER_ADMIN=1; shift ;;  # provision the E2E super admin from .env.e2e
    --install-e2e-ai-key) INSTALL_E2E_AI_KEY=1; shift ;;  # install the E2E AI key from .env.e2e
    -h|--help)
      cat <<EOF
Usage: infra/scripts/deploy.sh [options]

  --dev-certs          Use Let's Encrypt staging certificates.
  --skip-backup        Skip pre-deploy DB backup (DEV ONLY — never use in production).
  --skip-migrations    Skip migration step (DEV ONLY).
  --create-demo-org    After deploy, provision the E2E sandbox org "test ai org"
                       from .env.e2e (E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD/E2E_ORG_SLUG).
                       Idempotent. Requires .env.e2e at the repo root.
  --create-e2e-super-admin
                       After deploy, provision the E2E super admin account from
                       .env.e2e (E2E_SUPERADMIN_EMAIL/E2E_SUPERADMIN_PASSWORD).
                       Idempotent: re-syncs the password. Requires .env.e2e.
  --install-e2e-ai-key After deploy, install E2E_AI_PROVIDER/E2E_AI_KEY from
                       .env.e2e as the ACTIVE AI key of the platform (as the E2E
                       super admin) and of the E2E sandbox org (as its organiser).
                       Switches off any other key active there. Idempotent.
                       Needs both accounts: combine with the two flags above.
  -h, --help           Show this help.

For a fast single-service rebuild without a full deploy, see redeploy.sh.
To (re)provision the demo org without a full deploy, run the seeder directly
(after: set -a; source .env; source .env.e2e; set +a; source infra/scripts/lib/database-url.sh):
  MYCLASH_ROOT_DIR="\$PWD" docker compose --env-file .env -f infra/docker-compose.prod.yml run --rm \\
    -e SUPABASE_URL=http://supabase-auth:9999 \\
    -e DATABASE_URL \\
    -e E2E_ADMIN_EMAIL -e E2E_ADMIN_PASSWORD -e E2E_ORG_SLUG \\
    api node /app/scripts/create-demo-org.mjs
A value goes in by name only: a command line is readable by every user of the host.
EOF
      exit 0
      ;;
    *) err "Unknown option: $1"; exit 1 ;;
  esac
done

# ── Prerequisites ────────────────────────────────────────────────
run_privileged() {
  if [[ "$EUID" -eq 0 ]]; then
    "$@"
  else
    sudo "$@"
  fi
}

require_privilege() {
  if [[ "$EUID" -ne 0 ]] && ! command -v sudo &>/dev/null; then
    err "Missing sudo and current user is not root. Cannot install prerequisites."
    exit 1
  fi
}

is_debian() {
  [[ -r /etc/os-release ]] || return 1
  # shellcheck disable=SC1091
  source /etc/os-release
  [[ "${ID:-}" == "debian" || " ${ID_LIKE:-} " == *" debian "* ]]
}

install_apt_packages() {
  local packages=("$@")
  [[ "${#packages[@]}" -gt 0 ]] || return 0
  require_privilege
  warn "Missing Debian packages: ${packages[*]}"
  confirm "Install missing packages with apt now?" || { err "Prerequisite install declined"; exit 1; }
  export DEBIAN_FRONTEND=noninteractive
  run_privileged apt-get update -qq
  run_privileged apt-get install -y -qq "${packages[@]}"
}

install_docker_engine() {
  require_privilege
  confirm "Install/repair Docker Engine and Compose plugin from Docker's Debian apt repo?" || {
    err "Docker install declined"
    exit 1
  }

  export DEBIAN_FRONTEND=noninteractive
  run_privileged apt-get update -qq
  run_privileged apt-get install -y -qq ca-certificates curl gnupg
  run_privileged install -m 0755 -d /etc/apt/keyrings
  if [[ ! -f /etc/apt/keyrings/docker.gpg ]]; then
    curl -fsSL https://download.docker.com/linux/debian/gpg \
      | run_privileged gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    run_privileged chmod a+r /etc/apt/keyrings/docker.gpg
  fi

  # shellcheck disable=SC1091
  source /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" \
    | run_privileged tee /etc/apt/sources.list.d/docker.list >/dev/null
  run_privileged apt-get update -qq
  run_privileged apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  if command -v systemctl &>/dev/null; then
    run_privileged systemctl enable --now docker
  fi
}

ensure_docker_access() {
  if docker info >/dev/null 2>&1; then
    ok "Docker daemon reachable"
    return
  fi

  if [[ "$EUID" -ne 0 ]] && command -v sudo &>/dev/null && sudo docker info >/dev/null 2>&1; then
    warn "Docker works with sudo, but current user cannot access Docker directly."
    confirm "Add ${USER:-current user} to the docker group? You must reconnect before deploying." || {
      err "Docker group update declined"
      exit 1
    }
    run_privileged usermod -aG docker "${USER}"
    err "Docker group updated. Log out/in or reconnect SSH, then rerun deploy."
    exit 1
  fi

  err "Docker daemon is not reachable. Check Docker service status and permissions."
  exit 1
}

ensure_prerequisites() {
  hdr "Checking server prerequisites"

  if ! is_debian; then
    err "This deploy self-heal path supports Debian only."
    err "Run the server bootstrap manually or adapt infra/scripts/vps-bootstrap.sh first."
    exit 1
  fi
  ok "Debian-compatible OS detected"

  local missing_packages=()
  command -v git >/dev/null 2>&1 || missing_packages+=(git)
  command -v curl >/dev/null 2>&1 || missing_packages+=(curl)
  command -v node >/dev/null 2>&1 || missing_packages+=(nodejs)
  command -v gzip >/dev/null 2>&1 || missing_packages+=(gzip)
  command -v flock >/dev/null 2>&1 || missing_packages+=(util-linux)
  command -v jq >/dev/null 2>&1 || missing_packages+=(jq)
  command -v gpg >/dev/null 2>&1 || missing_packages+=(gnupg)
  command -v lsb_release >/dev/null 2>&1 || missing_packages+=(lsb-release)
  [[ "${#missing_packages[@]}" -eq 0 ]] || install_apt_packages "${missing_packages[@]}"

  require_cmd git
  require_cmd curl
  require_cmd node
  require_cmd gzip
  require_cmd flock
  require_cmd jq

  if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
    install_docker_engine
  fi
  require_cmd docker
  docker compose version >/dev/null 2>&1 || { err "Docker Compose v2 plugin missing"; exit 1; }
  ensure_docker_access
  ok "Prerequisites ready"
}

print_secret_key() {
  local key="$1"
  local value="${!key-}"
  [[ -n "$value" ]] || return 0
  printf "    %-40s %s\n" "$key" "$value"
}

print_generated_credentials() {
  [[ -n "${GENERATED_CREDENTIALS:-}" ]] || return 0

  warn "Generated plaintext credentials (also saved to .env on this server):"
  while IFS=$'\t' read -r service username password; do
    [[ -n "$service" ]] || continue
    printf "    %-40s %s\n" "${service}_USERNAME" "$username"
    printf "    %-40s %s\n" "${service}_PASSWORD" "$password"
  done <<< "$GENERATED_CREDENTIALS"
}

# Boxed super admin credentials, printed at the end of the Deployment secrets
# section so the operator saves them with the rest of the vault material.
#
# Every line is derived from WIDTH — no hand-counted padding — and the padded
# text stays pure ASCII on purpose: printf's %-*s pads by bytes under a C
# locale, so a multi-byte dash in a padded string silently shifts the border.
# Box-drawing characters only ever appear in literal format strings.
print_super_admin_credentials() {
  local email="${SEED_ADMIN_EMAIL:-admin@${DOMAIN}}"
  local password="${SEED_ADMIN_PASSWORD:-}"
  local title="SUPER ADMIN CREDENTIALS - SAVE THESE NOW"
  local stored="Stored in .env on this server."
  local state

  case "$SUPER_ADMIN_STATE" in
    created)  state="Account created this deploy - change the password now." ;;
    synced)   state="Password synced from .env and verified." ;;
    existing) state="Account already existed; roles verified." ;;
    *)        state="Bootstrap reported an issue - these values may not work." ;;
  esac

  local rows=("$title" "Email:    $email" "Password: $password" "$stored" "$state")

  # Widen the box rather than burst it when a generated password is long.
  local width=62
  local row
  for row in "${rows[@]}"; do
    (( ${#row} + 4 > width )) && width=$(( ${#row} + 4 ))
  done

  local rule='' i
  for ((i = 0; i < width; i++)); do rule+='═'; done

  local inner=$((width - 2))
  printf '╔%s╗\n' "$rule"
  printf '║  %-*s║\n' "$inner" "$title"
  printf '╠%s╣\n' "$rule"
  printf '║  %-*s║\n' "$inner" "Email:    $email"
  printf '║  %-*s║\n' "$inner" "Password: $password"
  printf '╠%s╣\n' "$rule"
  printf '║  %-*s║\n' "$inner" "$stored"
  printf '║  %-*s║\n' "$inner" "$state"
  printf '╚%s╝\n' "$rule"
}

print_deployment_secrets() {
  hdr "Deployment secrets"
  warn "This output contains secrets. Save it to your vault and treat terminal logs as sensitive."

  local secret_keys=(
    TRAEFIK_DASHBOARD_AUTH
    TRAEFIK_DASHBOARD_PASSWORD
    STUDIO_BASIC_AUTH
    STUDIO_PASSWORD
    POSTGRES_PASSWORD
    AUTHENTICATOR_PASSWORD
    SUPABASE_AUTH_ADMIN_PASSWORD
    SUPABASE_STORAGE_ADMIN_PASSWORD
    COOKIE_SECRET
    SUPABASE_JWT_SECRET
    SUPABASE_REALTIME_SECRET
    SUPABASE_REALTIME_DB_ENC_KEY
    SUPABASE_REALTIME_API_SECRET
    SUPABASE_ANON_KEY
    SUPABASE_SERVICE_ROLE_KEY
    MYCLASH_GUEST_JWT_SECRET
    MYCLASH_STAFF_JWT_SECRET
    PHOTO_TOKEN_SECRET
    PHOTO_DEVICE_JWT_SECRET
    VAPID_PUBLIC_KEY
    VAPID_PRIVATE_KEY
    OPS_RUNNER_SECRET
    AI_KEY_SECRET
    RESEND_API_KEY
    SMTP_PASS
    BACKUP_SCW_ACCESS_KEY
    BACKUP_SCW_SECRET_KEY
    GOOGLE_OAUTH_CLIENT_SECRET
  )
  # SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are deliberately absent: they print
  # in the credentials box below instead of as two anonymous rows here.

  for key in "${secret_keys[@]}"; do
    print_secret_key "$key"
  done

  if [[ -n "${GENERATED_CREDENTIALS:-}" ]]; then
    echo
    print_generated_credentials
  else
    echo
    info "No new credentials were generated in this deploy."
    info "The current Traefik dashboard password is in .env as TRAEFIK_DASHBOARD_PASSWORD."
    info "The current Supabase Studio password is in .env as STUDIO_PASSWORD."
  fi

  echo
  print_super_admin_credentials
}

print_service_health_diagnostics() {
  local services=("$@")

  warn "Docker Compose service snapshot:"
  "${COMPOSE[@]}" ps || true

  for svc in "${services[@]}"; do
    local id
    id=$("${COMPOSE[@]}" ps -q "$svc" 2>/dev/null || true)
    if [[ -z "$id" ]]; then
      warn "$svc: no container found"
      continue
    fi

    warn "$svc diagnostics:"
    docker inspect --format='  Status: {{.State.Status}}' "$id" 2>/dev/null || true
    docker inspect --format='  Health: {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || true
    docker inspect --format='  Healthcheck: {{json .Config.Healthcheck.Test}}' "$id" 2>/dev/null || true
    docker inspect --format='  Health log: {{json .State.Health.Log}}' "$id" 2>/dev/null || true
  done
}

ensure_prerequisites

# ── Lock ─────────────────────────────────────────────────────────
LOCK_FILE="$ROOT_DIR/.deploy.lock"
mc_lock_deploy "$LOCK_FILE" "Another deploy is already running."

# Set once the checkout has moved, cleared before the build: a run that stops in
# between leaves the new code on disk under the old containers, so say how to go back.
PULL_WAY_BACK=""
on_exit() {
  local rc=$?
  rm -f "$LOCK_FILE"
  if [[ "$rc" -ne 0 && -n "$PULL_WAY_BACK" ]]; then
    warn "The checkout moved to the new commit, but nothing was rebuilt. To go back: git reset --hard $PULL_WAY_BACK"
  fi
}
trap on_exit EXIT

# A backup, a restore or a container action of the ops runner that started before the lock
# above would run beside this deploy: under its compose calls the checkout would move, and the
# rebuild would recreate the runner mid-job. Wait for it, before anything moves (ruling 898).
mc_wait_for_ops_jobs

# ── Pull latest code ─────────────────────────────────────────────
# Before validation, so .env is repaired by the NEW ensure-prod-env and every
# later step runs the new code (ruling 400).
hdr "Updating code from git"

mc_pull_then_reexec "$SCRIPT_DIR/deploy.sh" "${ORIG_ARGS[@]}"
NEW_COMMIT="$PULLED_COMMIT"
# previousCommit = the last commit a deploy recorded in the manifest, which is truer
# than HEAD: with a hand pull before this run, the pre-pull HEAD is already the new
# commit, and rollback.sh would "roll back" to itself.
CURRENT_COMMIT="$(mc_manifest_deployed_commit)"
[[ "$CURRENT_COMMIT" == "unknown" ]] && CURRENT_COMMIT="$PRE_PULL_COMMIT"
[[ "$CURRENT_COMMIT" != "$NEW_COMMIT" ]] && PULL_WAY_BACK="$CURRENT_COMMIT"

# ── Validate config ──────────────────────────────────────────────
hdr "Validating configuration"

ENV_RESULT=$(node scripts/ensure-prod-env.mjs .env)
ok ".env validated/repaired"
# The JSON holds the generated passwords: it goes in through the environment,
# never as an argument, which every user of the host can read (ruling 425).
GENERATED_KEYS=$(ENV_RESULT="$ENV_RESULT" node -e "const r=JSON.parse(process.env.ENV_RESULT); console.log((r.generated||[]).join(' '))")
GENERATED_CREDENTIALS=$(ENV_RESULT="$ENV_RESULT" node -e "const r=JSON.parse(process.env.ENV_RESULT); for (const c of r.generatedCredentials||[]) console.log([c.service,c.username,c.password].join('\t'))")
PROMPTED_KEYS=$(ENV_RESULT="$ENV_RESULT" node -e "const r=JSON.parse(process.env.ENV_RESULT); console.log((r.prompted||[]).join(' '))")
NORMALIZED_KEYS=$(ENV_RESULT="$ENV_RESULT" node -e "const r=JSON.parse(process.env.ENV_RESULT); console.log((r.normalized||[]).join(' '))")
[[ -n "$PROMPTED_KEYS" ]] && info "Captured required values: $PROMPTED_KEYS"
[[ -n "$NORMALIZED_KEYS" ]] && info "Normalized values: $NORMALIZED_KEYS"

set -a
# .env is deploy-time state, never committed — nothing to follow (see .shellcheckrc).
# shellcheck source=/dev/null
source ./.env
set +a

[[ -n "$GENERATED_KEYS" ]] && warn "New secrets generated; the final Deployment secrets section will print all vault values."
[[ -n "$GENERATED_CREDENTIALS" ]] && warn "New plaintext credentials generated; save them from the final Deployment secrets section."

: "${DOMAIN:?Missing DOMAIN in .env}"
: "${LETSENCRYPT_EMAIL:?Missing LETSENCRYPT_EMAIL in .env}"
: "${TRAEFIK_DASHBOARD_AUTH:?Missing TRAEFIK_DASHBOARD_AUTH in .env}"
# Written by ensure-prod-env above, in the same pass as the hash — if this is
# empty the two have been edited apart and the dashboard password is lost.
: "${TRAEFIK_DASHBOARD_PASSWORD:?Missing TRAEFIK_DASHBOARD_PASSWORD in .env}"
: "${STUDIO_BASIC_AUTH:?Missing STUDIO_BASIC_AUTH in .env}"
: "${STUDIO_PASSWORD:?Missing STUDIO_PASSWORD in .env}"
: "${POSTGRES_PASSWORD:?Missing POSTGRES_PASSWORD in .env}"
: "${SUPABASE_JWT_SECRET:?Missing SUPABASE_JWT_SECRET in .env}"
: "${SUPABASE_REALTIME_SECRET:?Missing SUPABASE_REALTIME_SECRET in .env}"
: "${SUPABASE_REALTIME_DB_ENC_KEY:?Missing SUPABASE_REALTIME_DB_ENC_KEY in .env}"
: "${SUPABASE_REALTIME_API_SECRET:?Missing SUPABASE_REALTIME_API_SECRET in .env}"
: "${SUPABASE_ANON_KEY:?Missing SUPABASE_ANON_KEY in .env}"
: "${SUPABASE_SERVICE_ROLE_KEY:?Missing SUPABASE_SERVICE_ROLE_KEY in .env}"
: "${MYCLASH_GUEST_JWT_SECRET:?Missing MYCLASH_GUEST_JWT_SECRET in .env}"
: "${MYCLASH_STAFF_JWT_SECRET:?Missing MYCLASH_STAFF_JWT_SECRET in .env}"
: "${PHOTO_TOKEN_SECRET:?Missing PHOTO_TOKEN_SECRET in .env}"
: "${PHOTO_DEVICE_JWT_SECRET:?Missing PHOTO_DEVICE_JWT_SECRET in .env}"
: "${COOKIE_SECRET:?Missing COOKIE_SECRET in .env}"
: "${RESEND_API_KEY:?Missing RESEND_API_KEY in .env}"
: "${MAIL_FROM:?Missing MAIL_FROM in .env}"
: "${SMTP_PASS:?Missing SMTP_PASS in .env}"
: "${AUTHENTICATOR_PASSWORD:?Missing AUTHENTICATOR_PASSWORD in .env}"
: "${SUPABASE_AUTH_ADMIN_PASSWORD:?Missing SUPABASE_AUTH_ADMIN_PASSWORD in .env}"
: "${SUPABASE_STORAGE_ADMIN_PASSWORD:?Missing SUPABASE_STORAGE_ADMIN_PASSWORD in .env}"
: "${POSTGRES_USER:=supabase_admin}"
: "${POSTGRES_DB:=myclash}"
# DATABASE_URL for the one-off commands below, never for the running containers (ruling 394).
source "$SCRIPT_DIR/lib/database-url.sh"
# The ops agent's key seed (ruling 885: one owner with restore.sh and rollback.sh).
source "$SCRIPT_DIR/lib/ops-agent-seed.sh"
# The ops agent's deploy check starts at the end (rulings 906-908).
source "$SCRIPT_DIR/lib/ops-agent-wake.sh"

ok "Environment variables present"

# Every account password this run sends GoTrue, against GoTrue's own rule, before the build:
# GoTrue 2.198 refuses a weak one on an admin create too, and only minutes in. Values go to the
# check by name (ruling 425); .env.e2e is read in a subshell, as its own steps read it later.
# Its errors are silenced HERE: bash prints the line it cannot parse, password and all, and
# `load_env_e2e` below already stops on that file.
deploy_password_names=(SEED_ADMIN_PASSWORD)
[[ "$CREATE_DEMO_ORG" -eq 1 ]] && deploy_password_names+=(E2E_ADMIN_PASSWORD)
[[ "$CREATE_E2E_SUPER_ADMIN" -eq 1 ]] && deploy_password_names+=(E2E_SUPERADMIN_PASSWORD)
if ! (
  if [[ -f .env.e2e ]]; then
    set -a
    # shellcheck source=/dev/null
    source ./.env.e2e 2>/dev/null || true
    set +a
  fi
  node scripts/check-deploy-passwords.mjs infra/docker-compose.prod.yml "${deploy_password_names[@]}"
); then
  err "GoTrue would refuse the password(s) above (.env / .env.e2e): at least 12 characters,"
  err "with a lowercase letter, an uppercase letter, a digit and a symbol. Fix them and run again."
  exit 1
fi
ok "Account passwords meet GoTrue's rule"

# Compose command and certificate mode (TLS_CERTS in .env; --dev-certs records staging there).
source "$SCRIPT_DIR/lib/compose.sh"
mc_compose_init
mc_require_cert_mode
[[ "$MC_TLS_CERTS" == staging ]] && warn "Using Let's Encrypt staging certificates (TLS_CERTS=staging)"

# ── VAPID / Web Push keys ─────────────────────────────────────────
hdr "Web Push (VAPID) keys"

# ensure-prod-env made or repaired the pair above (scripts/ensure-vapid-env.mjs); this says what it did.
VAPID_OUTCOME=$(ENV_RESULT="$ENV_RESULT" node -e "const v=JSON.parse(process.env.ENV_RESULT).vapid||{}; console.log(v.replacedPublicKey?'replaced':v.generated?'generated':v.repaired?'repaired':'kept')")
case "$VAPID_OUTCOME" in
  replaced) warn "VAPID_PRIVATE_KEY was missing: a new key pair was saved to .env. Every device must allow notifications again." ;;
  generated) ok "VAPID keys generated and saved to .env" ;;
  repaired) warn "VAPID keys repaired in .env (a short private key padded, or the public key rebuilt): push notifications can be sent again." ;;
  *) ok "VAPID keys already configured" ;;
esac

# The cache of the scoring pad's service worker follows the deploy by itself: the
# page registers <mount>/sw.js?v=<GIT_COMMIT served> (apps/web-staff worker-registration.ts).
# Nothing is stamped into a file here. The sed that did so had stopped matching the
# file, behind `|| true`, and web-public's worker has no cache; web-admin has no worker.

# ── Prepare directories ──────────────────────────────────────────
# Only the backups live here, at the repo root. The services log to stdout; the
# database, Redis and storage keep their data in named volumes; Traefik keeps its
# certificates under infra/data/traefik (compose paths are relative to infra/) and
# creates acme.json itself, mode 600 (ruling 832).
hdr "Preparing backup directories"

mkdir -p backups/pre-deploy backups/nightly
ok "Directories ready"

# ── Pre-deploy backup ────────────────────────────────────────────
# Runs after the pull: `compose ps`/`exec` here read the NEW compose file. A commit
# that renames the db service must keep this probe finding the running database.
hdr "Pre-deploy database backup"

if [[ "$SKIP_BACKUP" -eq 1 ]]; then
  warn "Skipping pre-deploy backup (--skip-backup)"
# A `ps` that fails (the daemon unreachable) is not a first deploy
# (lib/db-running.sh): it stops the deploy, as a failed dump does, rather than
# going on with no backup.
elif mc_db_state; [[ "$MC_DB_STATE" == unknown ]]; then
  err "docker compose ps failed — cannot take the pre-deploy backup, aborting deploy: $MC_DB_PS_REASON"
  exit 1
elif [[ "$MC_DB_STATE" == stopped ]]; then
  warn "Database not running — skipping pre-deploy backup (likely first deploy)"
else
  TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
  BACKUP_FILE="backups/pre-deploy/${TIMESTAMP}.sql.gz"
  info "Dumping to $BACKUP_FILE"
  if "${COMPOSE[@]}" exec -T db \
       pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" 2>/dev/null | gzip > "$BACKUP_FILE"; then
    ok "Backup created: $BACKUP_FILE ($(du -h "$BACKUP_FILE" | cut -f1))"
  else
    err "Backup failed — aborting deploy"
    exit 1
  fi

  # Prune backups older than 30 days
  find backups/pre-deploy -name "*.sql.gz" -mtime +30 -delete 2>/dev/null || true
fi

# ── System version manifest ──────────────────────────────────────
mc_write_system_versions_manifest \
  deploy \
  "$CURRENT_COMMIT" \
  "$NEW_COMMIT" \
  "$(mc_now_utc)" \
  "${SUDO_USER:-${USER:-unknown}}" \
  "${BACKUP_FILE:-none}"

# ── Build ────────────────────────────────────────────────────────
hdr "Building images"

# From here a failure has its own recovery messages (migrations, rollback.sh).
PULL_WAY_BACK=""

# Compose gives every container this commit (`${GIT_COMMIT:-unknown}`). Exported
# HERE, after the last `source ./.env`: the empty `GIT_COMMIT=` of .env.example
# emptied an earlier export, and every container said "unknown" — the pad's
# offline cache then never followed a deploy. check-infra-review pins the order.
export GIT_COMMIT="$NEW_COMMIT"

"${COMPOSE[@]}" build
ok "Images built"

# ── Service database users (ruling 390) ──────────────────────────
# Before the migrations and `up -d`: on a database made before each service had its
# own user, GoTrue, PostgREST and Storage could not log in. Refuse here, while the old
# stack still runs; the only change by then is the db container itself (recreated
# when its settings changed).
"${COMPOSE[@]}" up -d --wait db >/dev/null
mc_require_service_role_passwords "${COMPOSE[@]}" || exit 1
ok "Service database users have their passwords"

# ── Migrations ───────────────────────────────────────────────────
hdr "Running database migrations"

if [[ "$SKIP_MIGRATIONS" -eq 1 ]]; then
  warn "Skipping migrations (--skip-migrations)"
else
  # Migration runs as a one-off compose run command, not a service.
  # Failure here exits the script before `up` is called — old containers stay up.
  if ! "${COMPOSE[@]}" \
         run --rm -e DATABASE_URL api node packages/db/scripts/migrate.mjs; then
    err "Migration failed — deploy aborted; previous version is still running"
    err "Investigate, then either fix and re-run, or rollback with: infra/scripts/rollback.sh"
    exit 1
  fi
  ok "Migrations applied"
fi

# ── Bring up new stack ───────────────────────────────────────────
hdr "Starting stack"

# Bound `up -d` with a hard timeout. Compose v2's progress renderer has been
# observed parking on the last frame even after every container is healthy
# (likely a TTY/SSH interaction with the depends_on wait state machine). We
# don't actually rely on `up -d`'s exit code for readiness — the healthcheck
# poll below is the source of truth. So: an interrupted `up -d` (124 timeout,
# 137 SIGKILL/OOM, 143 SIGTERM) falls through with a warning; any other non-zero
# is still a real failure and aborts.
#
# Capture the exit code with `|| rc=$?` — NOT `if ! cmd; then rc=$?`. Inside a
# negated `if`, `$?` holds the *inverted* status (always 0 when the branch runs),
# so the old form silently reported every failure as "exit 0".
#
# 240s, not 120s: the web tier now waits on `api: service_healthy`
# (infra/docker-compose.prod.yml), so this call blocks for the API's boot plus
# its first successful probe — ~30-40s more than when it returned as soon as the
# api container was created. A timeout here is NOT harmless. Compose would exit
# with web-public/web-staff/web-admin never recreated, their OLD containers still
# running and healthy, and the poll below would pass on them: a deploy that
# reports success while three services run the previous image.
#
# The worker stops first, on its own (lib/worker-drain.sh): its stop may wait
# minutes for the job in flight, which this bound would cut, and which would hold
# back the start of every container this `up -d` recreates.
mc_drain_worker
UP_TIMEOUT=240
rc=0
timeout --kill-after=10 "$UP_TIMEOUT" \
  "${COMPOSE[@]}" up -d || rc=$?
if [[ "$rc" -ne 0 ]]; then
  if [[ "$rc" -eq 124 || "$rc" -eq 137 || "$rc" -eq 143 ]]; then
    warn "docker compose up -d exited abnormally (code $rc: timeout/killed) — retrying once"
    # `up -d` is idempotent: everything already converged stays put, and anything
    # the killed run never reached is created now. The hang this guards against
    # is compose's progress renderer parking AFTER the work is done, so the retry
    # normally returns immediately. Whatever it leaves behind, the healthcheck
    # poll below is still the source of truth.
    rc=0
    timeout --kill-after=10 "$UP_TIMEOUT" \
      "${COMPOSE[@]}" up -d || rc=$?
    if [[ "$rc" -ne 0 ]]; then
      warn "retry also exited $rc — verifying container state via healthcheck poll"
    fi
  else
    err "docker compose up -d failed (exit $rc)"
    print_service_health_diagnostics supabase-rest supabase-storage api
    exit 1
  fi
fi
ok "Stack started"

# Traefik boots even when its plugins fail to fetch (AbortOnPluginFailure stays
# false on purpose), so nothing else would tell the operator the edge lost
# GeoBlock/Fail2Ban. Report loudly; don't abort a deploy over it.
mc_warn_if_plugins_failed || true

# ── Wait for healthchecks ────────────────────────────────────────
hdr "Waiting for services to become healthy"

# Two tiers, and check-infra-review fails the build if a service with a
# healthcheck appears in neither. supabase-studio sat unhealthy for two days
# because it was in no list at all and nothing here looked at it.
#
# The split is not about importance, it is about what aborting achieves. This
# runs AFTER `up -d` has already replaced every container, so exiting does not
# roll anything back — it only skips the steps below (super-admin bootstrap,
# smoke test, .last-deploy.json). Worth it when the public surface is down, or
# when no job runs (the worker); actively harmful when the operator console is the
# only thing sick.
#
# CRITICAL — users cannot use the site. The worker is here since it alone runs the
# jobs (ruling 817): with it down, no notification, auto-lock or alert email goes
# out, the alert being itself one of its jobs, and nothing else would say so.
CRITICAL_SERVICES=(traefik db redis supabase-auth supabase-storage api
  web-public web-staff web-admin web-marketing worker)
# ADVISORY — degraded, not down. Reported by name at the end of the run.
# supabase-realtime sits here deliberately: live surfaces need it, and fall back
# to polling without it. Its healthcheck once answered 200 for weeks while every
# public websocket was 403'd; since ruling 504 it asks /api/ping as the tenant,
# the way a socket does, and it stays ADVISORY by choice (ruling 509). When it is
# listed below, `docker logs myclash-supabase-realtime 2>&1 | grep myclash-realtime-start`
# says whether the tenant was written.
ADVISORY_SERVICES=(supabase-realtime supabase-meta supabase-studio ops-runner)

RETRIES=20
DELAY=3
# Advisory services are polled once the critical tier is already green, so the
# stack has had a minute to settle and a healthy one answers on the first pass.
ADVISORY_RETRIES=10

# Poll one service until healthy. `{{if .State.Health}}` matters: the bare
# `.State.Health.Status` prints `<no value>` for a container with no healthcheck
# at all, which reads as "not ready yet" and burns the whole retry budget.
wait_for_health() {
  local svc="$1" retries="$2" id health
  for i in $(seq 1 "$retries"); do
    id=$("${COMPOSE[@]}" ps -q "$svc" 2>/dev/null || true)
    health=$(docker inspect \
      --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' \
      "$id" 2>/dev/null || echo "unknown")
    if [[ "$health" == "healthy" ]]; then
      return 0
    fi
    if [[ "$i" -eq "$retries" ]]; then
      LAST_HEALTH="$health"
      return 1
    fi
    info "Attempt $i/$retries — $svc status: $health"
    sleep "$DELAY"
  done
  return 1
}

for svc in "${CRITICAL_SERVICES[@]}"; do
  if wait_for_health "$svc" "$RETRIES"; then
    ok "$svc healthy"
    continue
  fi
  err "$svc did not become healthy after $((RETRIES * DELAY))s (status: ${LAST_HEALTH:-unknown})"
  print_service_health_diagnostics "$svc"
  err "Check logs: MYCLASH_ROOT_DIR=\"\$PWD\" docker compose --env-file .env -f infra/docker-compose.prod.yml logs --tail=100 $svc"
  exit 1
done

DEGRADED_SERVICES=()
for svc in "${ADVISORY_SERVICES[@]}"; do
  if wait_for_health "$svc" "$ADVISORY_RETRIES"; then
    ok "$svc healthy"
    continue
  fi
  warn "$svc did not become healthy after $((ADVISORY_RETRIES * DELAY))s (status: ${LAST_HEALTH:-unknown})"
  DEGRADED_SERVICES+=("$svc")
done

# One call for the whole set: the helper opens with a full `compose ps`, so
# calling it per service would print that table once per sick container.
if [[ "${#DEGRADED_SERVICES[@]}" -gt 0 ]]; then
  print_service_health_diagnostics "${DEGRADED_SERVICES[@]}"
fi

# A plugin that downloads and then rejects its config logs nothing, so the grep
# above cannot see it. Probe the routers to prove the middlewares built.
#
# Deliberately AFTER the health wait: the probe reads real responses through the
# edge, and a backend Traefik has no healthy server for answers 502 with no
# security-headers — indistinguishable from a chain that failed to build. Only
# once the services are healthy is a header-less response actually the edge's
# fault.
mc_verify_edge_plugins || true

# ── Bootstrap super admin (first deploy only) ────────────────────
hdr "Super admin bootstrap"

# Secrets go in by name, from the environment `set -a` loaded `.env` into: a
# command line is readable by every user of the host (ruling 425). The api
# service's own compose environment already carries SUPABASE_SERVICE_ROLE_KEY.
BOOTSTRAP_RESULT=$("${COMPOSE[@]}" \
  run --rm \
  -e SUPABASE_URL="http://supabase-auth:9999" \
  -e DATABASE_URL \
  -e SEED_ADMIN_EMAIL="${SEED_ADMIN_EMAIL:-admin@${DOMAIN}}" \
  -e SEED_ADMIN_PASSWORD \
  api node /app/scripts/bootstrap-super-admin.mjs || echo '{"error":"bootstrap failed"}')

BOOTSTRAP_CREATED=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.created?'yes':'no')}catch{console.log('unknown')}" "$BOOTSTRAP_RESULT")
BOOTSTRAP_PASSWORD_SYNCED=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.passwordSynced?'yes':'no')}catch{console.log('unknown')}" "$BOOTSTRAP_RESULT")
BOOTSTRAP_PASSWORD_VERIFIED=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.passwordVerified?'yes':'no')}catch{console.log('unknown')}" "$BOOTSTRAP_RESULT")
BOOTSTRAP_ERROR=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.error||'')}catch{console.log('parse error')}" "$BOOTSTRAP_RESULT")
BOOTSTRAP_DETAIL=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.detail?JSON.stringify(r.detail):'')}catch{console.log('')}" "$BOOTSTRAP_RESULT")

# The credentials themselves are not printed here — they would scroll away
# under the seeder, smoke test and `compose ps` table. The final Deployment
# secrets section prints them, using SUPER_ADMIN_STATE for the footer.
if [[ -n "$BOOTSTRAP_ERROR" ]]; then
  SUPER_ADMIN_STATE=failed
  warn "Super admin bootstrap reported an issue: $BOOTSTRAP_ERROR"
  [[ -n "$BOOTSTRAP_DETAIL" ]] && warn "Bootstrap detail: $BOOTSTRAP_DETAIL"
  [[ "$BOOTSTRAP_ERROR" == "Failed to verify synced admin user password" ]] && warn "SEED_ADMIN_PASSWORD was not accepted by GoTrue."
  warn "You can run it manually (with .env and lib/database-url.sh sourced, from the repo root): MYCLASH_ROOT_DIR=\"\$PWD\" docker compose --env-file .env -f infra/docker-compose.prod.yml run --rm -e DATABASE_URL -e SUPABASE_URL=http://supabase-auth:9999 -e SEED_ADMIN_EMAIL=${SEED_ADMIN_EMAIL:-admin@${DOMAIN}} -e SEED_ADMIN_PASSWORD api node /app/scripts/bootstrap-super-admin.mjs"
elif [[ "$BOOTSTRAP_CREATED" == "yes" && "$BOOTSTRAP_PASSWORD_VERIFIED" == "yes" ]]; then
  SUPER_ADMIN_STATE=created
  ok "Super admin account created — credentials print in the final Deployment secrets section"
elif [[ "$BOOTSTRAP_PASSWORD_SYNCED" == "yes" && "$BOOTSTRAP_PASSWORD_VERIFIED" == "yes" ]]; then
  SUPER_ADMIN_STATE=synced
  ok "Super admin account already exists — password synced and verified from SEED_ADMIN_PASSWORD"
else
  SUPER_ADMIN_STATE=existing
  ok "Super admin account already exists — bootstrap roles verified"
fi

# ── Ops agent key ─────────────────────────────────────────────────
# The ops agent's key from .env (lib/ops-agent-seed.sh). An empty OPS_AGENT_KEY turns the
# agent off: every agent key is revoked. A failure warns and never stops the deploy.
mc_seed_ops_agent

# Loads .env.e2e for the opt-in E2E steps below. $1 names the flag that needs it.
load_env_e2e() {
  if [[ ! -f .env.e2e ]]; then
    err ".env.e2e not found at repo root — required for $1"
    err "Copy .env.e2e.example to .env.e2e and fill in the keys $1 reads (see --help)"
    exit 1
  fi

  set -a
  # Same as .env: operator-supplied, gitignored, nothing to follow. Present on
  # this box it would resolve and stay quiet — CI checks out without it.
  # shellcheck source=/dev/null
  source ./.env.e2e
  set +a
}

# ── Demo / E2E sandbox org (opt-in) ──────────────────────────────
if [[ "$CREATE_DEMO_ORG" -eq 1 ]]; then
  hdr "Creating demo organization"

  load_env_e2e --create-demo-org
  : "${E2E_ADMIN_EMAIL:?Missing E2E_ADMIN_EMAIL in .env.e2e}"
  : "${E2E_ADMIN_PASSWORD:?Missing E2E_ADMIN_PASSWORD in .env.e2e}"
  : "${E2E_ORG_SLUG:?Missing E2E_ORG_SLUG in .env.e2e}"

  DEMO_ORG_RESULT=$("${COMPOSE[@]}" \
    run --rm \
    -e SUPABASE_URL="http://supabase-auth:9999" \
    -e DATABASE_URL \
    -e E2E_ADMIN_EMAIL="${E2E_ADMIN_EMAIL}" \
    -e E2E_ADMIN_PASSWORD \
    -e E2E_ORG_SLUG="${E2E_ORG_SLUG}" \
    -e DEMO_ORG_NAME="test ai org" \
    api node /app/scripts/create-demo-org.mjs || echo '{"error":"create-demo-org failed"}')

  DEMO_ORG_ERROR=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.error||'')}catch{console.log('parse error')}" "$DEMO_ORG_RESULT")
  DEMO_ORG_DETAIL=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.detail?JSON.stringify(r.detail):'')}catch{console.log('')}" "$DEMO_ORG_RESULT")

  if [[ -n "$DEMO_ORG_ERROR" ]]; then
    warn "Demo org creation reported an issue: $DEMO_ORG_ERROR"
    [[ -n "$DEMO_ORG_DETAIL" ]] && warn "Bootstrap detail: $DEMO_ORG_DETAIL"
    warn "You can run it manually — see: infra/scripts/deploy.sh --help"
  else
    ok "Demo organization 'test ai org' (${E2E_ORG_SLUG}) ready; owner ${E2E_ADMIN_EMAIL}"
  fi
fi

# ── E2E super admin (opt-in) ─────────────────────────────────────
# A second super admin for the platform-console specs (27, 30). It must stay a
# separate account from E2E_ADMIN_EMAIL — see .env.e2e.example. The same
# idempotent seeder as the main super admin, fed the E2E credentials: the env
# prefix overrides SEED_ADMIN_* for this one command, and the password goes in
# by name (ruling 425).
if [[ "$CREATE_E2E_SUPER_ADMIN" -eq 1 ]]; then
  hdr "Creating E2E super admin"

  load_env_e2e --create-e2e-super-admin
  : "${E2E_SUPERADMIN_EMAIL:?Missing E2E_SUPERADMIN_EMAIL in .env.e2e}"
  : "${E2E_SUPERADMIN_PASSWORD:?Missing E2E_SUPERADMIN_PASSWORD in .env.e2e}"

  E2E_SUPER_RESULT=$(SEED_ADMIN_EMAIL="$E2E_SUPERADMIN_EMAIL" SEED_ADMIN_PASSWORD="$E2E_SUPERADMIN_PASSWORD" \
    "${COMPOSE[@]}" \
    run --rm \
    -e SUPABASE_URL="http://supabase-auth:9999" \
    -e DATABASE_URL \
    -e SEED_ADMIN_EMAIL \
    -e SEED_ADMIN_PASSWORD \
    api node /app/scripts/bootstrap-super-admin.mjs || echo '{"error":"e2e super admin bootstrap failed"}')

  E2E_SUPER_ERROR=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.error||'')}catch{console.log('parse error')}" "$E2E_SUPER_RESULT")
  E2E_SUPER_DETAIL=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.detail?JSON.stringify(r.detail):'')}catch{console.log('')}" "$E2E_SUPER_RESULT")

  if [[ -n "$E2E_SUPER_ERROR" ]]; then
    warn "E2E super admin creation reported an issue: $E2E_SUPER_ERROR"
    [[ -n "$E2E_SUPER_DETAIL" ]] && warn "Bootstrap detail: $E2E_SUPER_DETAIL"
  else
    ok "E2E super admin ${E2E_SUPERADMIN_EMAIL} ready; password synced from .env.e2e"
  fi
fi

# ── E2E AI key (opt-in) ──────────────────────────────────────────
# After the two account steps above: it signs in as both accounts. It writes
# through the running api (the key store encrypts and activates), reached on
# the internal network. Secrets go in by name (ruling 425).
if [[ "$INSTALL_E2E_AI_KEY" -eq 1 ]]; then
  hdr "Installing E2E AI key"

  load_env_e2e --install-e2e-ai-key
  : "${E2E_AI_PROVIDER:?Missing E2E_AI_PROVIDER in .env.e2e}"
  : "${E2E_AI_KEY:?Missing E2E_AI_KEY in .env.e2e}"

  E2E_AI_RESULT=$("${COMPOSE[@]}" \
    run --rm \
    -e SUPABASE_URL="http://supabase-auth:9999" \
    -e API_URL="http://api:4000/api/v1" \
    -e E2E_AI_PROVIDER -e E2E_AI_KEY -e E2E_AI_MODEL -e E2E_AI_BUDGET_EUR \
    -e E2E_SUPERADMIN_EMAIL -e E2E_SUPERADMIN_PASSWORD \
    -e E2E_ADMIN_EMAIL -e E2E_ADMIN_PASSWORD -e E2E_ORG_SLUG \
    api node /app/scripts/install-e2e-ai-key.mjs || echo '{"error":"install-e2e-ai-key failed"}')

  E2E_AI_ERROR=$(node -e "try{const r=JSON.parse(process.argv[1]);console.log(r.error||'')}catch{console.log('parse error')}" "$E2E_AI_RESULT")

  if [[ -n "$E2E_AI_ERROR" ]]; then
    warn "E2E AI key install reported an issue: $E2E_AI_ERROR (the cause is printed above)"
  else
    ok "E2E AI key (${E2E_AI_PROVIDER}) active in the platform slot and in ${E2E_ORG_SLUG}"
  fi
fi

# ── Smoke test ───────────────────────────────────────────────────
hdr "Smoke test"

if curl -fsSL "https://api.${DOMAIN}/health" >/dev/null 2>&1; then
  ok "API /health reachable"
else
  warn "API /health not reachable from this host (may be a DNS/firewall issue, not a deploy issue)"
fi

# The scoring pad registers its service worker under the commit it serves, and
# the worker's cache takes that as its version. A pad that serves another
# version (a container started without GIT_COMMIT says "unknown") keeps the old
# cache on every tablet, and says nothing there.
# `grep -F >/dev/null`, not `grep -q`: -q exits at the first match, curl then
# fails writing the rest (EPIPE), and pipefail turns a good deploy into a warning.
if curl -fsSL "https://staff.${DOMAIN}/login" 2>/dev/null | grep -F "sw.js?v=${GIT_COMMIT:0:8}" >/dev/null; then
  ok "Scoring pad serves its service worker as ${GIT_COMMIT:0:8}"
else
  warn "Scoring pad does not serve sw.js?v=${GIT_COMMIT:0:8}: the tablets keep their old offline cache"
fi
# On the organiser site only /staff/* reaches the pad: its worker must be there,
# not a page of the organiser app (O2a).
if curl -fsSL "https://admin.${DOMAIN}/staff/sw.js?v=${GIT_COMMIT:0:8}" 2>/dev/null | grep -F "CACHE_FAMILY" >/dev/null; then
  ok "Scoring pad's worker answers under admin.${DOMAIN}/staff"
else
  warn "admin.${DOMAIN}/staff/sw.js is not the pad's worker: no offline copy on the organiser site"
fi

# ── Record deploy metadata ───────────────────────────────────────
hdr "Recording deploy metadata"

# Single owner of the elapsed time: the summary below prints this same value, so
# what the operator reads on screen matches what status.sh reports later.
DEPLOY_DURATION=$(( $(date +%s) - DEPLOY_STARTED_AT ))
# One time for both records: the deploy ended now.
DEPLOYED_AT="$(mc_now_utc)"

cat > .last-deploy.json <<EOF
{
  "previousCommit": "$CURRENT_COMMIT",
  "deployedCommit": "$NEW_COMMIT",
  "deployedAt": "$DEPLOYED_AT",
  "deployedBy": "${SUDO_USER:-${USER:-unknown}}",
  "durationSeconds": $DEPLOY_DURATION,
  "backupFile": "${BACKUP_FILE:-none}"
}
EOF
ok "Metadata saved to .last-deploy.json"

# The manifest again, now with the time the deploy ended (ruling 941). The write before the build
# stamped its start, and the ops agent holds its repairs for 15 minutes after a deploy (ruling
# 887): from the start, a 20-minute build left no hold at all. Non-fatal, as in redeploy.sh: the
# stack is already up.
mc_write_system_versions_manifest \
  deploy \
  "$CURRENT_COMMIT" \
  "$NEW_COMMIT" \
  "$DEPLOYED_AT" \
  "${SUDO_USER:-${USER:-unknown}}" \
  "${BACKUP_FILE:-none}" ||
  warn "Could not refresh data/system-versions.json — the admin board shows the deploy's start time."

# ── Summary ──────────────────────────────────────────────────────
hdr "Deploy complete"

"${COMPOSE[@]}" ps

echo
ok "Deployed commit ${NEW_COMMIT:0:8} to https://${DOMAIN}"
echo "  Total time:          $(fmt_duration "$DEPLOY_DURATION")"
echo "  Rollback if needed:  infra/scripts/rollback.sh"
echo "  Status:              infra/scripts/status.sh"

# Repeated here because the advisory warnings above scroll off the top of a long
# deploy, which is exactly how a service stays broken for days.
if [[ "${#DEGRADED_SERVICES[@]}" -gt 0 ]]; then
  echo
  warn "Deployed, but these services are NOT healthy: ${DEGRADED_SERVICES[*]}"
  warn "They do not take the site down, so the deploy continued. Health logs are above."
fi

# Only a deploy that got this far wakes the ops agent (ruling 907). Never fails: the box below is
# the one print of newly generated credentials.
echo
mc_wake_ops_agent_after_deploy deploy "$NEW_COMMIT"

echo
print_deployment_secrets
