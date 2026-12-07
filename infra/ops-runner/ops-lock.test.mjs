import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DeployRunningError,
  OpsLockBusyError,
  RUNNER_INSTANCE_ID,
  UNREADABLE_LOCK_GRACE_MS,
  acquireOpsLock,
  inspectOpsLock,
  opsLockPath,
  readOpsLockState,
  releaseOpsLock,
  resetLiveTokensForTest,
  withOpsLock,
} from './ops-lock.mjs';

async function tempRoot() {
  const root = await mkdtemp(path.join(tmpdir(), 'myclash-ops-lock-'));
  await mkdir(path.join(root, 'backups'), { recursive: true });
  return root;
}

/** Plant a lock file directly, bypassing acquire, to stage a given verdict. */
async function plantLock(root, payload) {
  await writeFile(
    opsLockPath(root),
    typeof payload === 'string' ? payload : JSON.stringify(payload),
  );
}

const readLock = async (root) => JSON.parse(await readFile(opsLockPath(root), 'utf8'));
const fileExists = async (p) =>
  stat(p)
    .then(() => true)
    .catch(() => false);

test('a lock taken without saying how to check for a deploy is refused: no job can forget it', async () => {
  const root = await tempRoot();
  await assert.rejects(() => acquireOpsLock(root, { kind: 'backup' }), TypeError);
  assert.equal(await fileExists(opsLockPath(root)), false);
});

test('during a deploy the lock refuses with 409 deploy_running, a kind of busy, and is released', async () => {
  const root = await tempRoot();
  // Asked while the lock is held: a deploy that takes .deploy.lock and then asks the runner
  // (GET /ops-lock) sees this job, or this job sees the deploy. Never neither.
  const heldWhenAsked = [];
  const deployRunning = async () => {
    heldWhenAsked.push(await fileExists(opsLockPath(root)));
    return true;
  };
  const refused = await acquireOpsLock(root, { deployRunning, kind: 'restore' }).catch((e) => e);
  assert.ok(refused instanceof DeployRunningError);
  assert.ok(refused instanceof OpsLockBusyError);
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.code, 'deploy_running');
  assert.deepEqual(heldWhenAsked, [true]);
  assert.equal(await fileExists(opsLockPath(root)), false);

  let ran = false;
  await assert.rejects(
    () =>
      withOpsLock(root, { deployRunning, kind: 'delete-all' }, async () => {
        ran = true;
      }),
    DeployRunningError,
  );
  assert.equal(ran, false);
  // No deploy: the lock is taken as before.
  const handle = await acquireOpsLock(root, { deployRunning: async () => false, kind: 'backup' });
  assert.equal((await readLock(root)).kind, 'backup');
  await releaseOpsLock(handle);
});

test('a deploy check that throws releases the lock and passes its error on', async () => {
  const root = await tempRoot();
  const boom = new Error('check broke');
  const deployRunning = async () => {
    throw boom;
  };
  await assert.rejects(() => acquireOpsLock(root, { deployRunning, kind: 'backup' }), boom);
  assert.equal(await fileExists(opsLockPath(root)), false);
});

test('acquire takes the lock and stamps it with this process instance', async () => {
  const root = await tempRoot();
  const handle = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-1',
  });

  const written = await readLock(root);
  assert.equal(written.instanceId, RUNNER_INSTANCE_ID);
  assert.equal(written.operationId, 'op-1');
  assert.equal(written.kind, 'backup');
  assert.equal(written.token, handle.token);

  await releaseOpsLock(handle);
});

test('a genuinely running operation blocks a second acquire with a 409', async () => {
  const root = await tempRoot();
  const held = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-1',
  });

  await assert.rejects(
    () => acquireOpsLock(root, { deployRunning: null, kind: 'restore', operationId: 'op-2' }),
    (error) => {
      assert.ok(error instanceof OpsLockBusyError);
      assert.equal(error.statusCode, 409);
      return true;
    },
  );
  // The incumbent still owns the file.
  assert.equal((await readLock(root)).token, held.token);

  await releaseOpsLock(held);
});

test('a lock from a previous process instance is reclaimed, not obeyed', async () => {
  // THE wedge case: the container was killed mid-backup, so the cleanup
  // `finally` never ran and the lock outlived the process that took it.
  const root = await tempRoot();
  await plantLock(root, {
    token: 'token-from-a-dead-process',
    instanceId: 'a-previous-boot-of-the-runner',
    pid: 1,
    kind: 'backup',
    operationId: 'op-dead',
    startedAt: '2026-08-07T03:00:00.000Z',
  });

  const reclaimed = [];
  const handle = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-new',
    onReclaim: (state) => reclaimed.push(state.reason),
  });

  assert.deepEqual(reclaimed, ['foreign-instance']);
  assert.equal((await readLock(root)).operationId, 'op-new');

  await releaseOpsLock(handle);
});

test('a same-instance lock whose holder already finished is reclaimed', async () => {
  // Cleanup ran but the unlink failed: our own instance id, a token nobody holds.
  const root = await tempRoot();
  await plantLock(root, {
    token: 'never-handed-out',
    instanceId: RUNNER_INSTANCE_ID,
    pid: process.pid,
    kind: 'backup',
    operationId: 'op-abandoned',
    startedAt: '2026-08-07T03:00:00.000Z',
  });

  const reclaimed = [];
  const handle = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'delete-all',
    operationId: 'op-new',
    onReclaim: (state) => reclaimed.push(state.reason),
  });

  assert.deepEqual(reclaimed, ['abandoned']);
  await releaseOpsLock(handle);
});

test('a zero-byte legacy lock is reclaimed once past the grace window', async () => {
  // Locks written before this module existed carry no payload at all, so a
  // wedged VPS heals itself on the next operation instead of needing an SSH.
  const root = await tempRoot();
  await plantLock(root, '');

  const reclaimed = [];
  const handle = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-new',
    now: () => Date.now() + UNREADABLE_LOCK_GRACE_MS + 1_000,
    onReclaim: (state) => reclaimed.push(state.reason),
  });

  assert.deepEqual(reclaimed, ['unreadable']);
  await releaseOpsLock(handle);
});

test('a zero-byte lock inside the grace window is respected, not reclaimed', async () => {
  // Closes the create-then-write race: a lock caught mid-write must not be
  // mistaken for a leftover.
  const root = await tempRoot();
  await plantLock(root, '');

  await assert.rejects(
    () => acquireOpsLock(root, { deployRunning: null, kind: 'backup', operationId: 'op-new' }),
    OpsLockBusyError,
  );
});

test('release removes the lock so the next operation can run', async () => {
  const root = await tempRoot();
  const handle = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-1',
  });
  await releaseOpsLock(handle);

  assert.equal(await fileExists(opsLockPath(root)), false);
  const next = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'restore',
    operationId: 'op-2',
  });
  assert.equal((await readLock(root)).operationId, 'op-2');
  await releaseOpsLock(next);
});

test('a reclaimed holder must not delete the lock its reclaimer now owns', async () => {
  // Otherwise recovery is worse than the wedge: the abandoned operation's late
  // cleanup would strip the lock off a backup that is actively running.
  const root = await tempRoot();
  const abandoned = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-abandoned',
  });

  // Simulate the holder being forgotten (as a process restart would), which is
  // what lets the next contender classify the lock as abandoned.
  resetLiveTokensForTest();
  const reclaimer = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'restore',
    operationId: 'op-reclaimer',
  });

  await releaseOpsLock(abandoned);

  assert.equal(await fileExists(opsLockPath(root)), true);
  assert.equal((await readLock(root)).token, reclaimer.token);
  assert.equal((await readLock(root)).operationId, 'op-reclaimer');

  await releaseOpsLock(reclaimer);
});

test('withOpsLock releases the lock even when the body throws', async () => {
  const root = await tempRoot();

  await assert.rejects(
    () =>
      withOpsLock(root, { deployRunning: null, kind: 'delete-all' }, async () => {
        throw new Error('aws exited with 1');
      }),
    /aws exited with 1/,
  );

  assert.equal(await fileExists(opsLockPath(root)), false);
});

test('withOpsLock returns the body result and serialises against a held lock', async () => {
  const root = await tempRoot();
  assert.equal(
    await withOpsLock(root, { deployRunning: null, kind: 'delete-all' }, async () => 'done'),
    'done',
  );

  const held = await acquireOpsLock(root, {
    deployRunning: null,
    kind: 'backup',
    operationId: 'op-1',
  });
  await assert.rejects(
    () =>
      withOpsLock(root, { deployRunning: null, kind: 'delete-all' }, async () => 'should not run'),
    OpsLockBusyError,
  );
  await releaseOpsLock(held);
});

test('inspectOpsLock reports a missing lock as vanished rather than stale', async () => {
  const root = await tempRoot();
  assert.deepEqual(await inspectOpsLock(opsLockPath(root)), { verdict: 'vanished' });
});

// Slice 4b: what a deploy asks before it moves the checkout (GET /ops-lock, ruling 898).
test('readOpsLockState: held only while a job of this runner runs it, with its kind and start', async () => {
  const root = await tempRoot();
  assert.deepEqual(await readOpsLockState(root), { held: false, kind: null, since: null });
  await withOpsLock(root, { deployRunning: null, kind: 'container' }, async () => {
    const state = await readOpsLockState(root);
    assert.equal(state.held, true);
    assert.equal(state.kind, 'container');
    assert.equal(Number.isNaN(Date.parse(state.since)), false);
  });
  assert.deepEqual(await readOpsLockState(root), { held: false, kind: null, since: null });
});

test('readOpsLockState: a lock of an earlier runner process is not held', async () => {
  const root = await tempRoot();
  await plantLock(root, {
    token: 't',
    instanceId: 'an-earlier-process',
    kind: 'backup',
    startedAt: '2026-11-20T00:00:00.000Z',
  });
  assert.deepEqual(await readOpsLockState(root), { held: false, kind: null, since: null });
});
