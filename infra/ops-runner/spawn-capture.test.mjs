import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnCaptureWithRetry, spawnCaptureWithTimeout } from './spawn-capture.mjs';

/** A script that prints 10,000 `x` then `END`, in a file of its own (no `node -e`). */
function printer() {
  const dir = mkdtempSync(path.join(tmpdir(), 'spawn-capture-'));
  const file = path.join(dir, 'print.mjs');
  writeFileSync(file, "process.stdout.write('x'.repeat(10_000) + 'END');\n");
  return { file, dir };
}

/** The test's own timer: a cap that broke the capture must fail, not hang the run. */
function within(ms, promise) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

test('with maxChars, the capture keeps its last characters only', async () => {
  const { file, dir } = printer();
  try {
    const result = await within(
      15_000,
      spawnCaptureWithTimeout(process.execPath, [file], 10_000, { maxChars: 100 }),
    );
    assert.equal(result.code, 0);
    assert.ok(result.stdout.length <= 100, `kept ${result.stdout.length}`);
    assert.ok(result.stdout.endsWith('END'));
    assert.equal(result.capped, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A script that fails its first `failures` runs and then prints `ok`: it counts its runs in a file
 * of its own. `hang` makes a failing run wait forever instead of exiting 1.
 */
function flaky(failures, { hang = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spawn-retry-'));
  const file = path.join(dir, 'flaky.mjs');
  const runs = path.join(dir, 'runs.txt');
  writeFileSync(runs, '0');
  writeFileSync(
    file,
    [
      "import { readFileSync, writeFileSync } from 'node:fs';",
      `const runs = Number(readFileSync(${JSON.stringify(runs)}, 'utf8')) + 1;`,
      `writeFileSync(${JSON.stringify(runs)}, String(runs));`,
      `if (runs > ${failures}) process.stdout.write('ok');`,
      `else if (${hang}) setInterval(() => {}, 1000);`,
      "else { process.stderr.write('down'); process.exit(1); }",
      '',
    ].join('\n'),
  );
  return { file, dir, runs: () => Number(readFileSync(runs, 'utf8')) };
}

test('a run that fails once is run again, and the second answer is kept', async () => {
  const { file, dir, runs } = flaky(1);
  try {
    const result = await within(
      15_000,
      spawnCaptureWithRetry(process.execPath, [file], 5_000, { attempts: 2, pauseMs: 10 }),
    );
    assert.equal(result.code, 0);
    assert.equal(result.stdout, 'ok');
    assert.equal(result.tries, 2);
    assert.equal(runs(), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a run that times out is killed and run again', async () => {
  const { file, dir, runs } = flaky(1, { hang: true });
  try {
    const result = await within(
      15_000,
      spawnCaptureWithRetry(process.execPath, [file], 1_000, { attempts: 2, pauseMs: 10 }),
    );
    assert.equal(result.code, 0);
    assert.equal(result.timedOut, false);
    assert.equal(result.tries, 2);
    assert.equal(runs(), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a run that keeps failing stops after `attempts` runs and answers the last failure', async () => {
  const { file, dir, runs } = flaky(5);
  try {
    const result = await within(
      15_000,
      spawnCaptureWithRetry(process.execPath, [file], 5_000, { attempts: 2, pauseMs: 10 }),
    );
    assert.equal(result.code, 1);
    assert.equal(result.stderr, 'down');
    assert.equal(result.tries, 2);
    assert.equal(runs(), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a run that works the first time runs once', async () => {
  const { file, dir, runs } = flaky(0);
  try {
    const result = await within(
      15_000,
      spawnCaptureWithRetry(process.execPath, [file], 5_000, { attempts: 2, pauseMs: 10 }),
    );
    assert.equal(result.tries, 1);
    assert.equal(runs(), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('without maxChars, the capture is whole', async () => {
  const { file, dir } = printer();
  try {
    const result = await within(15_000, spawnCaptureWithTimeout(process.execPath, [file], 10_000));
    assert.equal(result.stdout.length, 10_003);
    assert.equal(result.capped, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
