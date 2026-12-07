#!/usr/bin/env bash
# myclash-restart-ops-runner: restart the ops runner, for the ops agent's watched SSH session only
# (docs/OPS_AGENT.md, "A watched SSH session"). Installed root:root 755 in /usr/local/bin and run
# as the operator's user through sudo, with no argument. A scheduled run never uses SSH.
#
# The ops agent never restarts the runner through the door: the runner is the door, and the job it
# runs dies with it. A restore killed halfway leaves the database half restored. So this refuses
# while a job could be running:
#   - a deploy holds .deploy.lock;
#   - the runner says one of its jobs holds the ops lock (ops-lock-probe.mjs, as deploy.sh asks);
#   - the runner does not answer, and the ops lock file is there: only the runner can say that
#     file is stale, and it cannot.
# Then it restarts the runner and waits for its healthcheck, and prints `after running <health>`.
#
# The race: a job that starts after the checks dies in the restart. The restart kills at once
# (`--time 0`): the runner has no SIGTERM handler, so a stop never let a job end cleanly, and
# before compose gave it `init: true` it was PID 1 and ignored the signal: Docker's default 10 s
# wait only kept it taking new jobs. The window left is the few
# milliseconds between the last check and the kill. A chunked upload still open holds no lock: the
# restart loses it (the runner sweeps it at start), and the database is not touched.
#
# Exit codes: 0 restarted and healthy; 1 refused, or restarted and not healthy; 2 bad usage.

set -uo pipefail

readonly NAME=myclash-ops-runner
# The healthcheck's first verdict comes after its interval (30 s) from the start.
readonly HEALTH_TRIES="${MC_HEALTH_TRIES:-40}"
readonly HEALTH_POLL_S="${MC_HEALTH_POLL_S:-3}"

refuse() {
  echo "refused: $*" >&2
  exit 1
}

if (($# != 0)); then
  echo "usage: myclash-restart-ops-runner (no argument)" >&2
  exit 2
fi

# The runner's working dir is the repo, at the host's own path (docker-compose.prod.yml).
state=$(timeout 30 docker inspect -f '{{.State.Running}} {{.Config.WorkingDir}}' "$NAME" 2>/dev/null) ||
  refuse "Docker does not answer about the container $NAME."
running="${state%% *}"
root="${state#* }"
[[ "$root" == /* ]] || refuse "could not read the runner's repo folder."

# A stopped runner runs no job.
if [[ "$running" == true ]]; then
  rc=0
  line=$(timeout 30 docker exec "$NAME" node infra/ops-runner/ops-lock-probe.mjs 2>/dev/null) || rc=$?
  ((rc == 0)) || line="unknown exec-exit-$rc"
  # stdout only, and its last line: Docker's warnings are never the answer.
  line="${line##*$'\n'}"
  case "$line" in
    free) ;;
    held\ *)
      # shellcheck disable=SC2086 # the probe prints three plain words
      set -- $line
      refuse "the runner's $2 job (since $3) holds the ops lock. Run this again when it has ended."
      ;;
    *)
      if [[ -e "$root/backups/.ops.lock" ]]; then
        refuse "the runner does not answer (${line:-no answer}), and the ops lock file is there" \
          "($root/backups/.ops.lock): a job may be running. Check 'docker top $NAME' first."
      fi
      ;;
  esac
fi

# Last, just before the restart: the probe above can take up to 30 s.
if [[ -e "$root/.deploy.lock" ]] && ! flock -n "$root/.deploy.lock" true; then
  refuse "a deploy is running (it holds .deploy.lock). Run this again when it has ended."
fi

echo "restart $NAME"
timeout 120 docker restart --time 0 "$NAME" >/dev/null || {
  echo "after restart-failed (Docker may still finish it: check 'docker ps')" >&2
  exit 1
}

health=unknown
for ((try = 1; try <= HEALTH_TRIES; try += 1)); do
  health=$(timeout 30 docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$NAME" 2>/dev/null) ||
    health=unknown
  case "$health" in
    healthy)
      echo "after running healthy"
      exit 0
      ;;
    unhealthy)
      echo "after running unhealthy"
      exit 1
      ;;
  esac
  sleep "$HEALTH_POLL_S"
done
echo "after running $health (no healthcheck verdict yet)"
exit 1
