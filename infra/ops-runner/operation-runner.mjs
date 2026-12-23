import { randomUUID } from 'node:crypto';
import { DeployRunningError, OpsLockBusyError } from './ops-lock.mjs';

/**
 * Backup and restore operations under the ops lock. Out of server.mjs so it can be tested
 * (server.mjs listens and awaits at the top level): the lock, the process runner and the history
 * writer are handed in as `deps` = { operations, acquire, release, run, appendHistory, sanitize }.
 *
 * `start(kind, createCommand, body)` returns `{ operation, started }`. `createCommand` resolves
 * `{ command, afterSuccess? }`; `afterSuccess` runs ONLY when the command exited 0 (an uploaded
 * night's files are deleted there, ruling 214: a failed restore must keep them).
 * `started` resolves, and never rejects:
 *   'running' — the lock was taken;
 *   'busy'    — another operation holds it (a scheduled try is retried, ruling 217);
 *   'deploy'  — a deploy holds `.deploy.lock`, or the runner cannot tell (retried the same way; a
 *               night it costs is recorded with that cause);
 *   'failed'  — the lock could not be taken for another reason (a full disk): a failed run.
 */
export function createOperationRunner(deps) {
  return { start: (kind, createCommand, body) => start(deps, kind, createCommand, body) };
}

/**
 * A start that a person asked for (D2 of the ops agent's slice 4): a held lock is their 409
 * `ops_busy` now, not a 202 whose operation fails a moment later; a deploy, their 409
 * `deploy_running`.
 */
export async function startOrRefuse(runner, kind, createCommand, body) {
  const { operation, started } = runner.start(kind, createCommand, body);
  const result = await started;
  if (result === 'busy') throw new OpsLockBusyError();
  if (result === 'deploy') throw new DeployRunningError();
  return operation;
}

function start(deps, kind, createCommand, body = {}) {
  const operation = {
    id: randomUUID(),
    kind,
    status: 'running',
    startedAt: new Date().toISOString(),
    source: body.location,
    backupId: body.backupId,
    scheduled: Boolean(body.scheduled),
    dueAt: body.dueAt ?? null,
    logTail: [],
  };
  // A scheduled try that meets the lock held is retried every tick: it is listed only once it
  // runs, or the screen would poll a "running" operation that is gone the next instant.
  if (!operation.scheduled) deps.operations.set(operation.id, operation);
  let settle;
  const started = new Promise((resolve) => {
    settle = resolve;
  });
  void runLocked(deps, operation, createCommand, settle);
  return { operation, started };
}

async function runLocked(deps, operation, createCommand, settle) {
  let handle;
  try {
    handle = await deps.acquire(operation);
  } catch (error) {
    Object.assign(operation, failure(deps, error));
    if (error instanceof OpsLockBusyError) {
      settle(error instanceof DeployRunningError ? 'deploy' : 'busy');
      return;
    }
    deps.operations.set(operation.id, operation);
    await deps.appendHistory(operation).catch(() => undefined);
    settle('failed');
    return;
  }
  deps.operations.set(operation.id, operation);
  settle('running');

  // It stays `running` until its result is recorded: in between (the retention lists the bucket) a
  // reader would find nothing running, and the last result still the one before.
  let result = { status: 'success' };
  try {
    if (operation.kind === 'restore') {
      // The safety net: the state the restore is about to replace.
      await deps.run(operation, ['bash', 'infra/scripts/backup.sh']);
    }
    const { command, afterSuccess } = await createCommand();
    await deps.run(operation, command);
    await afterSuccess?.(operation);
  } catch (error) {
    result = failure(deps, error);
  } finally {
    result.finishedAt = new Date().toISOString();
    await deps.appendHistory({ ...operation, ...result }).catch(() => undefined);
    Object.assign(operation, result);
    await deps.release(handle);
  }
}

function failure(deps, error) {
  return {
    status: 'failed',
    error: deps.sanitize(error),
    // A refusal's code (the lock's `ops_busy`) lets the screen word it; Node's own codes (ENOENT…)
    // are not refusals and stay out, as in server.mjs's answer.
    ...(error?.statusCode && typeof error.code === 'string' ? { code: error.code } : {}),
    finishedAt: new Date().toISOString(),
  };
}
