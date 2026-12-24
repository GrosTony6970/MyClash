import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  BACKUP_TIMESTAMP_PATTERN,
  backupHistoryPath,
  backupSetsFromArtifacts,
  deriveLastBackup,
  enforceLocalRetention,
  expectedBackupArtifactFilenames,
  listLocalBackupArtifacts,
  newestSetBytes,
  nextBackupRun,
  parseAwsS3List,
  parseBackupFilename,
  readBackupHistory,
  readBackupHistoryState,
  readBackupSchedule,
  readBucket,
  writeBackupSchedule,
} from './backup-core.mjs';
import {
  BACKUP_HISTORY_LIMIT,
  backupHistoryAnswer,
  historyRecord,
} from './backup-history-answer.mjs';
import { createContainerActions, createDeployRunning } from './container-actions.mjs';
import { readContainerDetail } from './container-detail.mjs';
import { readContainerLog, readContainers } from './container-logs.mjs';
import { parseDfOutput } from './disk.mjs';
import { parseDockerInfo } from './host-info.mjs';
import { recentStrangers, serverLogins, serverState } from './host-server.mjs';
import { acquireOpsLock, readOpsLockState, releaseOpsLock, withOpsLock } from './ops-lock.mjs';
import { createOperationRunner, startOrRefuse } from './operation-runner.mjs';
import { createScheduledBackup, missedBackupRecord } from './scheduled-backup.mjs';
import {
  spawnCaptureWithRetry,
  spawnCaptureWithTimeout as spawnCaptureInRoot,
} from './spawn-capture.mjs';
import { createUploadSessions } from './upload-chunks.mjs';
import { handleUploadSessions, readJsonBody, sendError, sendJson } from './upload-routes.mjs';
import { createLoadReader } from './traffic-load.mjs';
import { createTraffic } from './traffic.mjs';
import {
  badRequest,
  listUploadArtifacts,
  removeAllUploads,
  removeUploadFiles,
  removeUploadSet,
  resolveUploadSet,
  restoreArgs,
} from './upload-store.mjs';

const PORT = Number(process.env.OPS_RUNNER_PORT ?? 4075);
const SECRET = process.env.OPS_RUNNER_SECRET ?? '';
// The repo, at the host's own path (the compose file mounts it there): Compose run from here hands
// its bind paths to the host's daemon. No default: a guessed path is the 2026-11-20 incident.
const ROOT_DIR = process.env.MYCLASH_ROOT_DIR;
if (!ROOT_DIR) {
  console.error('MYCLASH_ROOT_DIR is required');
  process.exit(1);
}
// The one owner of an uploaded backup file's limit (ruling 212: 2 GB; the env changes it). A
// value that is not a positive whole number would compare false and mean no limit at all.
const DEFAULT_UPLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const UPLOAD_MAX_BYTES = (() => {
  const value = Number(process.env.BACKUP_UPLOAD_MAX_BYTES ?? DEFAULT_UPLOAD_MAX_BYTES);
  if (Number.isSafeInteger(value) && value > 0) return value;
  console.warn(`BACKUP_UPLOAD_MAX_BYTES is not a byte count; using ${DEFAULT_UPLOAD_MAX_BYTES}.`);
  return DEFAULT_UPLOAD_MAX_BYTES;
})();
/**
 * Artifact shapes a batched `aws s3 rm --recursive` is allowed to touch. Kept
 * in lockstep with BACKUP_FILENAME_PATTERN / expectedBackupArtifactFilenames:
 * `.gpg` needs its own glob because a trailing-anchored pattern cannot match it.
 */
const CLOUD_ARTIFACT_INCLUDE_GLOBS = [
  'db-*.sql.gz',
  'db-*.sql.gz.gpg',
  'storage-*.tar.gz',
  'storage-*.tar.gz.gpg',
];
/** Keep propagated aws stderr readable in a UI banner. */
const AWS_ERROR_MAX_CHARS = 400;
// Well under the API's own budget for this call, so a stuck daemon surfaces as
// "docker info timed out" rather than as a bare client-side abort.
const HOST_INFO_TIMEOUT_MS = 5_000;
// The cloud bucket's listing, which `/status` and `/backups` wait for. One `aws s3 ls` takes about
// 1.3 s. With no limit, a slow bucket held both answers: the API's backups read gave up at 15 s,
// and the healthcheck, then on `/status`, marked the runner unhealthy (incident 2026-12-07). Two
// tries and the pause between them stay under the API's 15 s (OPS_RUNNER_TIMEOUT_MS).
const CLOUD_LIST_TIMEOUT_MS = 5_000;
const CLOUD_LIST_ATTEMPTS = 2;
const CLOUD_LIST_PAUSE_MS = 1_000;
const operations = new Map();
let backupSchedule = await readBackupSchedule(ROOT_DIR);
// Every job's lock refuses while a deploy holds .deploy.lock (ruling 887, every job since
// 2026-12-07): a backup or a restore that starts during a deploy dies when it replaces the runner.
const deployRunning = createDeployRunning(path.join(ROOT_DIR, '.deploy.lock'), {
  warn: (line) => console.warn(`[deploy-lock] ${line}`),
});
/** The options of every ops lock this server takes: its kind, the reclaim log, the deploy check. */
function jobLock(kind, extra = {}) {
  return { kind, ...extra, onReclaim: logReclaimedLock, deployRunning };
}
// An `afterSuccess` (retention after a backup, the used upload files after a restore) is
// best-effort and must not throw.
const operationRunner = createOperationRunner({
  operations,
  acquire: (operation) =>
    acquireOpsLock(ROOT_DIR, jobLock(operation.kind, { operationId: operation.id })),
  release: releaseOpsLock,
  run: appendProcess,
  appendHistory: appendBackupHistory,
  sanitize: sanitizeError,
});
const scheduledBackup = createScheduledBackup({
  start: (slot) =>
    startOperation('backup', backupCommand, { scheduled: true, dueAt: slot.slotAt.toISOString() })
      .started,
  recordMissed: (slot, now) =>
    appendBackupHistory(missedBackupRecord(slot, now)).catch((error) =>
      console.warn(`[schedule] could not record a missed night: ${sanitizeError(error)}`),
    ),
});
/** Free bytes of the stack's filesystem: an upload's room, and what a disk prune freed. */
async function freeBytes() {
  const disk = await statfs(ROOT_DIR);
  return disk.bavail * disk.bsize;
}
// A backup uploaded in chunks (ruling 216): see upload-chunks.mjs.
const uploadSessions = createUploadSessions({
  rootDir: ROOT_DIR,
  maxUploadBytes: UPLOAD_MAX_BYTES,
  freeBytes,
  safetyNetBytes: async () => newestSetBytes(await listLocalBackupArtifacts(ROOT_DIR)),
  verify: gzipIntact,
  withLock: (fn) => withOpsLock(ROOT_DIR, jobLock('upload'), fn),
  now: () => new Date(),
});

const COMPOSE_FLAGS = [
  '--env-file',
  path.join(ROOT_DIR, '.env'),
  '-f',
  'infra/docker-compose.prod.yml',
];
// Container start/restart, certificate renewal and the disk prune (container-actions.mjs): under
// the ops lock (ruling 886), which refuses while a deploy holds .deploy.lock (ruling 887).
const containerActions = createContainerActions({
  run: spawnCaptureWithTimeout,
  withLock: (kind, fn) => withOpsLock(ROOT_DIR, jobLock(kind), fn),
  freeBytes,
  composeFlags: COMPOSE_FLAGS,
});

// How busy MyClash is and whether the server copes (traffic.mjs, ops dashboard slice 8).
const traffic = createTraffic({
  rootDir: ROOT_DIR,
  readLoad: createLoadReader({ run: spawnCaptureWithTimeout }),
  marked: async () =>
    [...operations.values()].some((op) => op.kind === 'restore' && op.status === 'running') ||
    (await deployRunning()),
  timeZone: process.env.TZ || 'Europe/Paris',
  warn: (line) => console.warn(`[traffic] ${line}`),
});

if (!SECRET) {
  console.error('OPS_RUNNER_SECRET is required');
  process.exit(1);
}

// Before the server listens, so no upload can be mid-write: what is left is a crash's.
await uploadSessions
  .sweep({ boot: true })
  .catch((error) => console.warn(`[uploads] open uploads sweep failed: ${sanitizeError(error)}`));

const server = createServer(async (req, res) => {
  try {
    if (req.headers.authorization !== `Bearer ${SECRET}`) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    // The container's healthcheck: the runner answers, and nothing more. `/status` lists the cloud
    // bucket, and a slow bucket must not mark the runner dead (incident 2026-12-07).
    if (req.method === 'GET' && url.pathname === '/ping') {
      sendJson(res, 200, { ok: true });
      return;
    }
    if (await handleUploadSessions(req, res, url, uploadSessions)) return;
    if (req.method === 'GET' && url.pathname === '/status') {
      sendJson(res, 200, await statusResponse());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/disk') {
      sendJson(res, 200, await diskResponse());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/disk/prune') {
      sendJson(res, 200, await containerActions.runDiskPrune());
      return;
    }
    // What deploy.sh, redeploy.sh and rollback.sh ask before they move the checkout
    // (ops-lock-probe.mjs, infra/scripts/lib/ops-jobs-wait.sh).
    if (req.method === 'GET' && url.pathname === '/ops-lock') {
      sendJson(res, 200, await readOpsLockState(ROOT_DIR));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/host') {
      sendJson(res, 200, await hostResponse());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/backups') {
      sendJson(res, 200, await backupsResponse());
      return;
    }
    // What the ops dashboard judges each due backup from (backup-history-answer.mjs).
    if (req.method === 'GET' && url.pathname === '/backup-history') {
      sendJson(res, 200, await backupHistoryResponse());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/schedule') {
      sendJson(res, 200, scheduleResponse());
      return;
    }
    if (req.method === 'PUT' && url.pathname === '/schedule') {
      backupSchedule = await writeBackupSchedule(ROOT_DIR, await readJsonBody(req));
      sendJson(res, 200, scheduleResponse());
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/backups') {
      sendJson(res, 200, await deleteAllBackups(await readJsonBody(req)));
      return;
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/backups/')) {
      sendJson(res, 200, await deleteBackup(url));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/operations/backup') {
      // A held lock is the caller's 409 now (startOrRefuse), not a 202 that fails a moment later.
      sendJson(res, 202, {
        operation: await startOrRefuse(operationRunner, 'backup', backupCommand),
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/operations/restore') {
      const body = await readJsonBody(req);
      // Resolved now so a refusal is the caller's 400, and again under the lock: that is the
      // one that runs (an upload or a delete may land between the two).
      await restoreCommand(body);
      const { operation } = startOperation('restore', () => restoreCommand(body), body);
      sendJson(res, 202, { operation });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/operations/renew-certs') {
      sendJson(res, 200, await containerActions.runCertRenewal());
      return;
    }
    if (req.method === 'GET' && url.pathname.startsWith('/operations/')) {
      const id = path.basename(url.pathname);
      sendJson(res, operations.has(id) ? 200 : 404, operations.get(id) ?? { error: 'not_found' });
      return;
    }
    if (req.method === 'GET' && url.pathname.startsWith('/download/')) {
      await downloadBackup(url, res);
      return;
    }
    // The ops agent's container reads (container-logs.mjs): the name goes in raw, so the
    // refusal of a service off the log list is that module's.
    if (req.method === 'GET' && url.pathname === '/containers') {
      sendJson(res, 200, await readContainers(spawnCaptureWithTimeout, COMPOSE_FLAGS));
      return;
    }
    // Addresses, ports, CPU, memory, restarts and Docker's disk (container-detail.mjs, ruling 1026).
    if (req.method === 'GET' && url.pathname === '/container-detail') {
      sendJson(res, 200, await readContainerDetail(spawnCaptureWithTimeout, COMPOSE_FLAGS));
      return;
    }
    // The server under the containers, through read-only windows (host-server.mjs, slice 9).
    if (req.method === 'GET' && url.pathname === '/server-state') {
      sendJson(res, 200, await serverState({ rootDir: ROOT_DIR, run: spawnCaptureWithTimeout }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/server-logins') {
      sendJson(res, 200, await serverLogins());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/server-logins/recent') {
      sendJson(res, 200, await recentStrangers());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/traffic') {
      sendJson(res, 200, await traffic.answer());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/traffic/now') {
      sendJson(res, 200, await traffic.now());
      return;
    }
    const logMatch = /^\/logs\/([^/]*)$/u.exec(url.pathname);
    if (req.method === 'GET' && logMatch) {
      sendJson(
        res,
        200,
        await readContainerLog(spawnCaptureWithTimeout, COMPOSE_FLAGS, logMatch[1], url),
      );
      return;
    }
    const containerMatch = /^\/containers\/([A-Za-z0-9_-]+)\/(start|stop|restart)$/u.exec(
      url.pathname,
    );
    if (req.method === 'POST' && containerMatch) {
      const [, service, action] = containerMatch;
      sendJson(res, 200, await containerActions.runContainerAction(service, action));
      return;
    }
    sendJson(res, 404, { error: 'not_found' });
  } catch (error) {
    // Honour a status an operation deliberately chose (lock contention is a
    // 409, not a server fault) so the API can relay it as the same class
    // instead of flattening everything into a 503. A refusal's code and details ride along.
    sendError(res, error);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.info(`MyClash ops runner listening on http://0.0.0.0:${PORT}`);
});

// A night this runner did not see through (a deploy refused it, then replaced the runner) is
// pending again: the history says whether it ran.
scheduledBackup.resume(backupSchedule, await readBackupHistory(ROOT_DIR));
const scheduleTimer = setInterval(() => {
  void maybeRunScheduledBackup();
}, 30_000);
scheduleTimer.unref?.();
traffic.start();

/** The history before the files: a run recorded while the bucket is listed has none in the list. */
async function statusResponse() {
  const history = await readBackupHistory(ROOT_DIR);
  const { backups, cloudRead } = await backupsResponse();
  const runningOperation = [...operations.values()].find((op) => op.status === 'running') ?? null;
  return {
    generatedAt: new Date().toISOString(),
    cloudConfigured: s3Configured(),
    cloudRead,
    lastBackup: deriveLastBackup(history, backups, cloudRead),
    runningOperation,
  };
}

async function diskResponse() {
  const result = await spawnCapture('df', ['-P', '-B1', ROOT_DIR]);
  if (result.code !== 0) {
    throw new Error(result.stderr || 'df failed');
  }
  return { generatedAt: new Date().toISOString(), ...parseDfOutput(result.stdout) };
}

/**
 * Host identity and capacity, read from the docker daemon over the socket this
 * sidecar already mounts. The api container has neither the socket nor the host
 * filesystem, which is why this lives here at all.
 *
 * spawnCaptureWithTimeout, not spawnCapture: the latter has no timeout, and a
 * wedged daemon would hold this request open until the API's own abort fires —
 * turning a degraded panel into a stalled one.
 */
async function hostResponse() {
  const result = await spawnCaptureWithTimeout(
    'docker',
    ['info', '--format', '{{json .}}'],
    HOST_INFO_TIMEOUT_MS,
  );
  if (result.timedOut) {
    throw new Error(`docker info timed out after ${HOST_INFO_TIMEOUT_MS}ms`);
  }
  if (result.code !== 0) {
    throw new Error(result.stderr || 'docker info failed');
  }
  return { generatedAt: new Date().toISOString(), ...parseDockerInfo(result.stdout) };
}

async function backupsResponse() {
  const localArtifacts = await listLocalBackupArtifacts(ROOT_DIR);
  const { cloudRead, artifacts: cloudArtifacts } = await readBucket(
    s3Configured(),
    listCloudArtifacts,
  );
  const uploadArtifacts = await listUploadArtifacts(ROOT_DIR);
  return {
    generatedAt: new Date().toISOString(),
    cloudRead,
    backups: backupSetsFromArtifacts({ localArtifacts, cloudArtifacts, uploadArtifacts }),
  };
}

/**
 * In this order: the history, what runs, then the files (the bucket takes seconds to list). A backup
 * that ends in between still reads as running, and never as one that left no copy.
 */
async function backupHistoryResponse() {
  const { historyRead, records: history } = await readBackupHistoryState(ROOT_DIR);
  const running = [...operations.values()].find(
    (op) => op.kind === 'backup' && op.status === 'running',
  );
  const { backups: sets, cloudRead } = await backupsResponse();
  return backupHistoryAnswer({
    schedule: backupSchedule,
    history,
    historyRead,
    sets,
    cloudConfigured: s3Configured(),
    cloudRead,
    running,
  });
}

function scheduleResponse() {
  return {
    ...backupSchedule,
    nextRunAt: nextBackupRun(backupSchedule),
  };
}

/**
 * Record the outcome of a finished operation to a small bounded ring on
 * disk (the files alone can't tell a success from a stale older set), written atomically (temp + rename) so a concurrent /status read
 * never sees a torn file.
 *
 * Two writers can land together: an operation ending under the lock, and the scheduler
 * recording a missed night outside it. Both read, append and rename the same file, so the
 * writes go one after the other (one process: an in-memory queue is enough).
 */
let historyQueue = Promise.resolve();
function appendBackupHistory(operation) {
  const write = historyQueue.then(() => writeBackupHistory(operation));
  historyQueue = write.catch(() => undefined);
  return write;
}

async function writeBackupHistory(operation) {
  const record = historyRecord(operation, { bucketUsed: s3Configured() });
  const history = await readBackupHistory(ROOT_DIR);
  history.push(record);
  const trimmed = history.slice(-BACKUP_HISTORY_LIMIT);
  const filePath = backupHistoryPath(ROOT_DIR);
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(trimmed, null, 2)}\n`, 'utf8');
  await rename(tmpPath, filePath);
}

/** The slot, the busy retry and the missed night are `scheduled-backup.mjs`'s (ruling 217). */
async function maybeRunScheduledBackup(now = new Date()) {
  await scheduledBackup.tick(backupSchedule, now);
}

/**
 * The bucket's backup files, for a caller that knows a bucket is configured. Throws when the bucket
 * does not answer: a caller about to DELETE must not read an unreachable bucket as an empty one ("0
 * cloud sets deleted, success"), and the reads say `cloudRead: 'failed'` (`readBucket`), so an
 * outage degrades the inventory view instead of breaking it.
 */
async function listCloudArtifacts() {
  const result = await spawnCaptureWithRetry(
    'aws',
    [
      's3',
      'ls',
      `s3://${process.env.BACKUP_SCW_BUCKET}/myclash/`,
      '--endpoint-url',
      process.env.BACKUP_SCW_ENDPOINT,
    ],
    CLOUD_LIST_TIMEOUT_MS,
    { attempts: CLOUD_LIST_ATTEMPTS, pauseMs: CLOUD_LIST_PAUSE_MS, cwd: ROOT_DIR, env: awsEnv() },
  );
  if (result.code !== 0) {
    const reason = result.timedOut
      ? `the bucket did not answer within ${CLOUD_LIST_TIMEOUT_MS / 1000} s`
      : trimAwsError(result.stderr) || 'Could not list cloud backups.';
    // The reads show `cloudRead: 'failed'` and no more: this line is what says why.
    console.warn(`[backups] cloud listing failed after ${result.tries} tries: ${reason}`);
    throw new Error(reason);
  }
  return parseAwsS3List(result.stdout)
    .map((entry) => {
      const parsed = parseBackupFilename(entry.key);
      return parsed
        ? {
            ...parsed,
            sizeBytes: entry.sizeBytes,
            modifiedAt: entry.modifiedAt,
          }
        : null;
    })
    .filter(Boolean);
}

/** `{ operation, started }`: see operation-runner.mjs. */
function startOperation(kind, createCommand, body = {}) {
  return operationRunner.start(kind, createCommand, body);
}

/**
 * Announce a reclaimed lock in the container log. A wedged runner used to need
 * an operator to SSH in and delete the file; now it heals itself, so the only
 * trace left is this line — keep it loud enough to correlate with a crash.
 */
function logReclaimedLock(state) {
  console.warn(
    `[ops-lock] reclaimed a stale lock (${state.reason}); previous holder: ` +
      `${state.holder?.kind ?? 'unknown'} ${state.holder?.operationId ?? ''} started ${state.holder?.startedAt ?? 'unknown'}`,
  );
}

/**
 * Retention runs after a successful backup, never after a restore — a restore makes a
 * safety-net backup, the single set we would be pruning otherwise.
 */
function backupCommand() {
  return { command: ['bash', 'infra/scripts/backup.sh'], afterSuccess: runRetentionAfterBackup };
}

async function runRetentionAfterBackup(operation) {
  try {
    const localSummary = await enforceLocalRetention(ROOT_DIR, backupSchedule.retentionCountLocal);
    if (localSummary.deletedSets > 0) {
      addLog(
        operation,
        `[retention] local: pruned ${localSummary.deletedSets} set(s), ${localSummary.deletedFiles.length} file(s)\n`,
      );
    }
    if (s3Configured()) {
      const cloudSummary = await enforceCloudRetention(backupSchedule.retentionCountCloud);
      if (cloudSummary.deletedSets > 0) {
        addLog(
          operation,
          `[retention] cloud: pruned ${cloudSummary.deletedSets} set(s), ${cloudSummary.deletedFiles.length} file(s)\n`,
        );
      }
    }
  } catch (error) {
    // Retention is best-effort: log it and move on. A retention failure
    // must not flip a successful backup to "failed" — the data is safe.
    addLog(operation, `[retention] WARN ${sanitizeError(error)}\n`);
  }
}

/**
 * Cloud-side count-based retention. Mirrors `enforceLocalRetention` but
 * groups S3 artifacts (already parsed by `listCloudArtifacts`) by
 * timestamp and shells out to `aws s3 rm` for each over-quota artifact.
 * Only meaningful when `s3Configured()` is true — caller must check.
 */
async function enforceCloudRetention(retentionCount) {
  if (!Number.isInteger(retentionCount) || retentionCount < 1) {
    return { deletedSets: 0, deletedFiles: [] };
  }
  // A bucket that did not answer is not an empty one: throw, so the caller's catch writes
  // `[retention] WARN` into the backup's own log instead of a silent no-op prune.
  const artifacts = await listCloudArtifacts();
  if (artifacts.length === 0) return { deletedSets: 0, deletedFiles: [] };

  const byTimestamp = new Map();
  for (const artifact of artifacts) {
    const bucket = byTimestamp.get(artifact.timestamp) ?? [];
    bucket.push(artifact);
    byTimestamp.set(artifact.timestamp, bucket);
  }

  const sortedTimestamps = [...byTimestamp.keys()].sort((a, b) => b.localeCompare(a));
  const toDelete = sortedTimestamps.slice(retentionCount);
  const deletedFiles = [];
  for (const timestamp of toDelete) {
    const setArtifacts = byTimestamp.get(timestamp) ?? [];
    for (const artifact of setArtifacts) {
      const result = await spawnCapture('aws', [
        's3',
        'rm',
        `s3://${process.env.BACKUP_SCW_BUCKET}/myclash/${artifact.filename}`,
        '--endpoint-url',
        process.env.BACKUP_SCW_ENDPOINT,
      ]);
      if (result.code === 0) deletedFiles.push(artifact.filename);
    }
  }
  return { deletedSets: toDelete.length, deletedFiles };
}

/**
 * Wipe every local + S3 backup artifact in one shot. Requires a
 * literal confirmation token to guard against an accidental click;
 * the same token shape used for `restore`'s confirmation pattern.
 */
async function deleteAllBackups(body) {
  if (!body || body.confirmation !== 'DELETE ALL MYCLASH BACKUPS') {
    throw badRequest('Invalid confirmation.');
  }

  // Mutual exclusion with backup/restore. Without it a wipe can delete
  // artifacts while backup.sh is still writing them, or strip away the
  // safety-net backup a restore just took. Stays synchronous: the batched S3
  // delete below keeps this inside the API's request budget.
  return withOpsLock(ROOT_DIR, jobLock('delete-all'), async () => {
    const local = await deleteAllLocalBackups();
    const uploads = await removeAllUploads(ROOT_DIR);
    const cloud = s3Configured() ? await deleteAllCloudBackups() : emptyWipe();

    return {
      deleted: true,
      deletedLocalSets: local.timestamps.size,
      deletedCloudSets: cloud.timestamps.size,
      deletedUploadSets: uploads.deletedSets,
      deletedFiles: [...local.deletedFiles, ...uploads.deletedFiles, ...cloud.deletedFiles],
      failedFiles: [...local.failedFiles, ...uploads.failedFiles],
    };
  });
}

function emptyWipe() {
  return { deletedFiles: [], failedFiles: [], timestamps: new Set() };
}

async function deleteAllLocalBackups() {
  const artifacts = await listLocalBackupArtifacts(ROOT_DIR);
  const wipe = emptyWipe();
  for (const artifact of artifacts) {
    try {
      await rm(path.join(ROOT_DIR, 'backups', 'nightly', artifact.filename), { force: true });
      wipe.deletedFiles.push(artifact.filename);
      wipe.timestamps.add(artifact.timestamp);
    } catch {
      // Best-effort per file, but reported rather than discarded — a wipe that
      // silently left files behind is worse than one that says so.
      wipe.failedFiles.push(artifact.filename);
    }
  }
  return wipe;
}

/**
 * ONE batched delete, not one `aws` process per object: the CLI costs ~1-2s of
 * cold start each, and at 60 retained sets the per-object loop needed ~120
 * spawns — minutes past the API's 15s timeout, which is why this endpoint
 * appeared to fail while quietly succeeding underneath.
 */
async function deleteAllCloudBackups() {
  const artifacts = await listCloudArtifacts();
  if (artifacts.length === 0) return emptyWipe();

  const result = await spawnCapture('aws', [
    's3',
    'rm',
    `s3://${process.env.BACKUP_SCW_BUCKET}/myclash/`,
    '--recursive',
    // Filters apply in order: deny everything, then re-admit only the backup
    // artifact shapes, so --recursive can never reach a key this subsystem
    // does not own.
    '--exclude',
    '*',
    ...CLOUD_ARTIFACT_INCLUDE_GLOBS.flatMap((glob) => ['--include', glob]),
    '--endpoint-url',
    process.env.BACKUP_SCW_ENDPOINT,
  ]);
  if (result.code !== 0) {
    throw new Error(trimAwsError(result.stderr) || 'Could not delete cloud backups.');
  }

  return {
    deletedFiles: artifacts.map((artifact) => artifact.filename),
    failedFiles: [],
    timestamps: new Set(artifacts.map((artifact) => artifact.timestamp)),
  };
}

/** @returns `{ command, afterSuccess? }` for `runLocked`; a bad request throws a 400. */
async function restoreCommand(body) {
  if (!body || typeof body !== 'object') throw badRequest('Invalid restore payload.');
  const { location, backupId, includeStorage = true, confirmation } = body;
  if (!['local', 's3', 'upload'].includes(location)) throw badRequest('Invalid restore location.');
  if (confirmation !== `RESTORE MYCLASH ${backupId}`) throw badRequest('Invalid confirmation.');
  const restore = (args) => ['bash', 'infra/scripts/restore.sh', ...args];

  if (location === 's3') {
    return { command: restore(['--from-s3', assertTimestamp(backupId), '--yes']) };
  }
  if (location === 'local') {
    const dbPath = await findLocalArtifact(assertTimestamp(backupId), 'db');
    return {
      command: restore([dbPath, '--yes', includeStorage ? '--include-storage' : '--db-only']),
    };
  }
  // An upload restores the night's files together (ruling 209), and they go once it worked (214).
  const { args, used } = restoreArgs(
    await resolveUploadSet(ROOT_DIR, backupId),
    includeStorage,
    body.scope,
  );
  return {
    command: restore(args),
    afterSuccess: (operation) =>
      removeUploadFiles(ROOT_DIR, used).catch((error) =>
        addLog(
          operation,
          `[uploads] WARN could not remove the restored files: ${sanitizeError(error)}\n`,
        ),
      ),
  };
}

/**
 * An uploaded plain backup file is whole: `gzip -t`. A gzip that cannot start throws (a fault of
 * ours): read as "corrupt", the upload's good bytes would be thrown away.
 */
function gzipIntact(file) {
  return new Promise((resolve, reject) => {
    const child = spawn('gzip', ['-t', file], { cwd: ROOT_DIR, stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => resolve(code === 0));
  });
}

async function downloadBackup(url, res) {
  const backupId = path.basename(url.pathname);
  const location = url.searchParams.get('location') ?? 'local';
  const artifact = url.searchParams.get('artifact') ?? 'db';
  if (!['db', 'storage', 'bundle'].includes(artifact)) throw badRequest('Invalid artifact.');
  if (!['local', 's3', 'upload'].includes(location)) throw badRequest('Invalid location.');

  const filePath =
    location === 'upload'
      ? await uploadedFile(backupId, artifact)
      : location === 's3'
        ? await downloadS3Artifact(assertTimestamp(backupId), artifact)
        : await findLocalArtifact(assertTimestamp(backupId), artifact);

  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-disposition': `attachment; filename="${path.basename(filePath)}"`,
  });
  // A file deleted between the lookup and the open (a restore that just used it) must end this
  // response, not crash the runner with an unhandled stream error.
  createReadStream(filePath)
    .on('error', () => res.destroy())
    .pipe(res);
}

/**
 * Under the ops lock (busy → 409): a delete never pulls a file from under a backup writing it or
 * a restore reading it.
 */
async function deleteBackup(url) {
  const backupId = path.basename(url.pathname);
  const location = url.searchParams.get('location') ?? 'local';
  if (!['local', 's3', 'upload'].includes(location)) throw badRequest('Invalid backup location.');
  if (location !== 'upload') assertTimestamp(backupId);
  const deletedArtifacts = await withOpsLock(ROOT_DIR, jobLock('delete'), () => {
    if (location === 'upload') return removeUploadSet(ROOT_DIR, backupId);
    if (location === 's3') return deleteS3BackupArtifacts(backupId);
    return deleteLocalBackupArtifacts(backupId);
  });
  if (deletedArtifacts.length === 0) throw badRequest('No backup artifacts found to delete.');
  return { deleted: true, backupId, location, deletedArtifacts };
}

async function deleteLocalBackupArtifacts(timestamp) {
  const artifacts = await listLocalBackupArtifacts(ROOT_DIR);
  const candidates = new Set(
    artifacts
      .filter((artifact) => artifact.timestamp === timestamp)
      .map((artifact) => artifact.filename),
  );
  const deleted = [];
  for (const filename of expectedBackupArtifactFilenames(timestamp)) {
    if (!candidates.has(filename)) continue;
    await rm(path.join(ROOT_DIR, 'backups', 'nightly', filename), { force: true });
    deleted.push(filename);
  }
  return deleted;
}

async function deleteS3BackupArtifacts(timestamp) {
  if (!s3Configured()) throw new Error('Scaleway S3 is not configured.');
  // A bucket that did not answer is not an empty one: say so, never "No backup artifacts found".
  const artifacts = await listCloudArtifacts();
  const candidates = artifacts
    .filter((artifact) => artifact.timestamp === timestamp)
    .map((artifact) => artifact.filename);
  const deleted = [];
  for (const filename of candidates) {
    const result = await spawnCapture('aws', [
      's3',
      'rm',
      `s3://${process.env.BACKUP_SCW_BUCKET}/myclash/${filename}`,
      '--endpoint-url',
      process.env.BACKUP_SCW_ENDPOINT,
    ]);
    if (result.code !== 0) throw new Error(result.stderr || `Could not delete ${filename}.`);
    deleted.push(filename);
  }
  return deleted;
}

async function findLocalArtifact(timestamp, artifact) {
  const kind = artifact === 'storage' ? 'storage' : 'db';
  const base = kind === 'storage' ? `storage-${timestamp}.tar.gz` : `db-${timestamp}.sql.gz`;
  for (const candidate of [base, `${base}.gpg`]) {
    const filePath = path.join(ROOT_DIR, 'backups', 'nightly', candidate);
    if (await fileExists(filePath)) return filePath;
  }
  throw badRequest('Backup artifact not found.');
}

/** One file of an upload set; `bundle` = the database, else the images. */
async function uploadedFile(backupId, artifact) {
  const set = await resolveUploadSet(ROOT_DIR, backupId);
  const file =
    artifact === 'storage' ? set.storage : artifact === 'db' ? set.db : (set.db ?? set.storage);
  if (!file) throw badRequest('Uploaded backup artifact not found.');
  return file;
}

async function downloadS3Artifact(timestamp, artifact) {
  if (!s3Configured()) throw new Error('Scaleway S3 is not configured.');
  const kind = artifact === 'storage' ? 'storage' : 'db';
  const base = kind === 'storage' ? `storage-${timestamp}.tar.gz` : `db-${timestamp}.sql.gz`;
  const tempDir = path.join(ROOT_DIR, 'backups', 'tmp-downloads');
  await mkdir(tempDir, { recursive: true });
  for (const candidate of [base, `${base}.gpg`]) {
    const s3Path = `s3://${process.env.BACKUP_SCW_BUCKET}/myclash/${candidate}`;
    const target = path.join(tempDir, candidate);
    const result = await spawnCapture('aws', [
      's3',
      'cp',
      s3Path,
      target,
      '--endpoint-url',
      process.env.BACKUP_SCW_ENDPOINT,
      '--no-progress',
    ]);
    if (result.code === 0) return target;
  }
  throw new Error('Cloud backup artifact not found.');
}

async function appendProcess(operation, command) {
  await new Promise((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        MYCLASH_RESTORE_CONFIRM: '1',
        AWS_ACCESS_KEY_ID: process.env.BACKUP_SCW_ACCESS_KEY ?? '',
        AWS_SECRET_ACCESS_KEY: process.env.BACKUP_SCW_SECRET_KEY ?? '',
        AWS_DEFAULT_REGION: process.env.BACKUP_SCW_REGION ?? 'fr-par',
      },
    });
    child.stdout.on('data', (chunk) => addLog(operation, chunk));
    child.stderr.on('data', (chunk) => addLog(operation, chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command[0]} exited with ${code}`));
    });
  });
}

/**
 * spawn-capture.mjs's capture with a timeout, run in the repo root. `options.maxChars` bounds the
 * stdout held in memory (the log reads).
 */
function spawnCaptureWithTimeout(command, args, timeoutMs, options = {}) {
  return spawnCaptureInRoot(command, args, timeoutMs, { ...options, cwd: ROOT_DIR });
}

/** The environment of an `aws` call: the backup bucket's keys under the names the CLI reads. */
function awsEnv() {
  return {
    ...process.env,
    AWS_ACCESS_KEY_ID: process.env.BACKUP_SCW_ACCESS_KEY ?? '',
    AWS_SECRET_ACCESS_KEY: process.env.BACKUP_SCW_SECRET_KEY ?? '',
    AWS_DEFAULT_REGION: process.env.BACKUP_SCW_REGION ?? 'fr-par',
  };
}

async function spawnCapture(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: ROOT_DIR, env: awsEnv() });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.on('error', (error) => resolve({ code: 1, stdout, stderr: error.message }));
  });
}

function addLog(operation, chunk) {
  const lines = String(chunk)
    .replace(/\x1B\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  operation.logTail.push(...lines);
  operation.logTail = operation.logTail.slice(-80);
}

function s3Configured() {
  return Boolean(
    process.env.BACKUP_SCW_ACCESS_KEY &&
    process.env.BACKUP_SCW_SECRET_KEY &&
    process.env.BACKUP_SCW_BUCKET &&
    process.env.BACKUP_SCW_ENDPOINT,
  );
}

function assertTimestamp(value) {
  if (!BACKUP_TIMESTAMP_PATTERN.test(String(value))) throw badRequest('Invalid backup timestamp.');
  return String(value);
}

async function fileExists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

function sanitizeError(error) {
  return error instanceof Error ? error.message : 'Unknown operation error.';
}

/**
 * Collapse aws-cli stderr into one bounded line. These messages reach a
 * super-admin-only UI, so operational detail (endpoint, bucket) is acceptable
 * — a wall of retry noise is not.
 */
function trimAwsError(stderr) {
  const text = String(stderr ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
  return text.length > AWS_ERROR_MAX_CHARS ? `${text.slice(0, AWS_ERROR_MAX_CHARS)}…` : text;
}
