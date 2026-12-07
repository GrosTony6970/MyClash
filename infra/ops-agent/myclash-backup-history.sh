#!/usr/bin/env bash
# myclash-backup-history: print the backup schedule, its next run and the last backups and
# restores, for the ops agent's watched SSH session (docs/OPS_AGENT.md). Installed root:root 755 in
# /usr/local/bin and run as the operator's user through sudo, with no argument.
#
# The agent's account cannot read the repo, so the runner reads `data/` for it
# (infra/ops-runner/backup-history-print.mjs, which leaves each record's error text out). A runner
# that is not running cannot answer: Docker says so, and the script exits 1.

set -uo pipefail

if (($# != 0)); then
  echo "usage: myclash-backup-history (no argument)" >&2
  exit 2
fi

exec timeout 30 docker exec myclash-ops-runner node infra/ops-runner/backup-history-print.mjs
