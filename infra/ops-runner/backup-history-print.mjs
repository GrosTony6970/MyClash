/**
 * Prints the backup schedule, its next run and the last backups and restores, as JSON, for the ops
 * agent's watched SSH session. The host script `infra/ops-agent/myclash-backup-history.sh` runs it
 * inside the runner (`docker exec myclash-ops-runner node infra/ops-runner/backup-history-print.mjs`):
 * the runner's root (`MYCLASH_ROOT_DIR`) holds `data/`, and the agent's account cannot read
 * a file of the repo itself.
 *
 * A record's `error` is left out: it can quote what pg_dump or the AWS CLI said. Its `code` stays.
 */
import { pathToFileURL } from 'node:url';
import { nextBackupRun, readBackupHistory, readBackupSchedule } from './backup-core.mjs';

export const HISTORY_SHOWN = 15;

/**
 * The printed answer: the schedule, its next run, and the newest records first, without `error`. The
 * runner's `GET /backup-history` gives the same with more records (`backup-history-answer.mjs`).
 */
export function describeBackupHistory({
  schedule,
  history,
  now = new Date(),
  shown = HISTORY_SHOWN,
}) {
  return {
    schedule,
    nextRunAt: nextBackupRun(schedule, now),
    historyTotal: history.length,
    history: history
      .slice(-shown)
      .reverse()
      .map((record) => ({
        kind: record.kind ?? null,
        status: record.status ?? null,
        startedAt: record.startedAt ?? null,
        finishedAt: record.finishedAt ?? null,
        scheduled: Boolean(record.scheduled),
        dueAt: record.dueAt ?? null,
        bucketUsed: record.bucketUsed ?? null,
        backupId: record.backupId ?? null,
        source: record.source ?? null,
        code: record.code ?? null,
      })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The server's own root (server.mjs); `docker exec` inherits the container's environment.
  const rootDir = process.env.MYCLASH_ROOT_DIR;
  if (!rootDir) throw new Error('MYCLASH_ROOT_DIR is not set: run this inside the ops runner.');
  const answer = describeBackupHistory({
    schedule: await readBackupSchedule(rootDir),
    history: await readBackupHistory(rootDir),
  });
  console.log(JSON.stringify(answer, null, 2));
}
