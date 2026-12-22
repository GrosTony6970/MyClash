/**
 * What the ops runner answers on `GET /backup-history` (ops dashboard spec, slice 5): the facts from
 * which the dashboard says whether each due backup was covered. The schedule, the recorded results
 * without their error texts (`describeBackupHistory`), the sets that exist, and whether the history
 * and the bucket could be read. It judges nothing: the ops run's script does.
 *
 * No file name, path or error text leaves here: a set is a time, what it holds, and its size.
 */
import { describeBackupHistory } from './backup-history-print.mjs';

/** Results kept, backups and restores together: `data/backup-history.json` is a ring. */
export const BACKUP_HISTORY_LIMIT = 50;

/**
 * One finished run, as the history keeps it. `dueAt` is the slot of the schedule a night was due at:
 * a night held by the ops lock starts hours later. `bucketUsed` is whether a bucket was configured
 * then: one added later must not make the older backups look as if their copy was lost.
 */
export function historyRecord(operation, { bucketUsed }) {
  return {
    id: operation.id,
    kind: operation.kind,
    status: operation.status,
    startedAt: operation.startedAt,
    finishedAt: operation.finishedAt ?? new Date().toISOString(),
    scheduled: Boolean(operation.scheduled),
    dueAt: operation.dueAt ?? null,
    bucketUsed,
    backupId: operation.backupId ?? null,
    source: operation.source ?? null,
    error: operation.error ?? null,
    code: operation.code ?? null,
  };
}

function placeFacts(place) {
  const artifacts = place?.artifacts ?? [];
  const holds = (kind) => artifacts.some((artifact) => artifact.kind === kind);
  return {
    database: holds('db'),
    images: holds('storage'),
    bytes: artifacts.reduce((sum, artifact) => sum + (artifact.sizeBytes ?? 0), 0),
  };
}

/** `sets` are `backupSetsFromArtifacts` rows; an uploaded one is no backup of this server. */
export function backupHistoryAnswer({
  schedule,
  history,
  historyRead,
  sets,
  cloudConfigured,
  cloudRead,
  running = null,
  now = new Date(),
}) {
  return {
    generatedAt: now.toISOString(),
    ...describeBackupHistory({ schedule, history, now, shown: BACKUP_HISTORY_LIMIT }),
    historyFull: history.length >= BACKUP_HISTORY_LIMIT,
    historyRead,
    running: running ? { startedAt: running.startedAt } : null,
    cloudConfigured,
    cloudRead,
    sets: sets
      .filter((set) => !set.upload)
      .map((set) => ({
        timestamp: set.timestamp,
        vps: placeFacts(set.local),
        bucket: placeFacts(set.cloud),
      })),
  };
}
