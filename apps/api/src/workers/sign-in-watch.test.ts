// Ops dashboard slice 9 (rulings 1628, 1631, 1632): a sign-in that is not on the operator's list is
// told within minutes, once per account per day, and a read or a call that fails loses nothing.
import { describe, expect, it, vi } from 'vitest';
import { SIGN_IN_STATE_KEY } from '../modules/admin/runtime-health/sign-in-state';
import { OpsAgentWake } from './ops-agent-wake';
import { makeDeps, healthy } from './runtime-health-monitor.fixtures';
import { SignInWatch } from './sign-in-watch';

const NOW = Date.parse('2026-12-23T07:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const signedIn = (account: string | null, at: number) => ({
  account,
  at: new Date(at).toISOString(),
});
const answer = (...strangers: object[]) => ({ read: 'ok', listSet: true, strangers });

function build({ configured = true, status = 200 as number | null } = {}) {
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  };
  const runner = { answer: answer() as unknown };
  const call = { status };
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => {
    if (call.status === null) throw new Error('marker-network');
    return new Response('{}', { status: call.status });
  });
  const said: string[] = [];
  const logger = { log: () => undefined, warn: (line: string) => void said.push(line) };
  const env = configured
    ? { OPS_AGENT_WAKE_URL: 'https://fire.test', OPS_AGENT_WAKE_TOKEN: 't' }
    : {};
  const wake = new OpsAgentWake({
    env,
    logger,
    redis,
    processRole: 'worker',
    fetchFn: fetchFn as never,
  });
  const readRecent = vi.fn(async () => {
    if (runner.answer instanceof Error) throw runner.answer;
    return runner.answer;
  });
  const watch = new SignInWatch({ wake, readRecent, redis, logger });
  const texts = () =>
    fetchFn.mock.calls.map(([, init]) => (JSON.parse(String(init.body)) as { text: string }).text);
  return { watch, runner, call, texts, store, redis, readRecent, said };
}

describe('a sign-in that is not on the list', () => {
  it('wakes the ops agent once, and says no name', async () => {
    const { watch, runner, texts, store } = build();
    runner.answer = answer(signedIn('mallory', NOW - MINUTE));
    await expect(watch.tick(NOW)).resolves.toBe('told');
    await expect(watch.tick(NOW + 5 * MINUTE)).resolves.toBe('nothing');
    expect(texts()).toEqual(['alert sign-in']);
    // The console and a backup of Redis hold no account of the server.
    expect(store.get(SIGN_IN_STATE_KEY)).not.toContain('mallory');
    expect(Object.keys(JSON.parse(store.get(SIGN_IN_STATE_KEY)!) as object)).toEqual([
      expect.stringMatching(/^[0-9a-f]{64}$/),
    ]);
  });

  it('is told once per account per day, however often it signs in', async () => {
    const { watch, runner, texts } = build();
    for (let n = 0; n < 10; n += 1) {
      runner.answer = answer(signedIn('mallory', NOW + n * HOUR));
      await watch.tick(NOW + n * HOUR);
    }
    expect(texts()).toHaveLength(1);
    // Another account is another notice; one call tells both when they come together.
    runner.answer = answer(
      signedIn('mallory', NOW),
      signedIn('root', NOW + 10 * HOUR),
      signedIn(null, NOW + 10 * HOUR),
    );
    await expect(watch.tick(NOW + 10 * HOUR)).resolves.toBe('told');
    expect(texts()).toHaveLength(2);
    // The next day, the same old sign-in is still in the 26 hours: it was told. A new one was not.
    runner.answer = answer(signedIn('mallory', NOW));
    await expect(watch.tick(NOW + 25 * HOUR)).resolves.toBe('nothing');
    runner.answer = answer(signedIn('mallory', NOW + 25 * HOUR));
    await expect(watch.tick(NOW + 25 * HOUR)).resolves.toBe('told');
    expect(texts()).toHaveLength(3);
  });

  it('is not told a day later of a sign-in made in the day after the notice', async () => {
    const { watch, runner, texts } = build();
    runner.answer = answer(signedIn('mallory', NOW));
    await watch.tick(NOW);
    // Half an hour later once more, and never again: the next email says it, not the phone.
    runner.answer = answer(signedIn('mallory', NOW + HOUR / 2));
    for (const hours of [1, 24, 25, 26])
      await expect(watch.tick(NOW + hours * HOUR)).resolves.toBe('nothing');
    expect(texts()).toHaveLength(1);
  });

  it('is not told twice when one read between two failed', async () => {
    const { watch, runner, texts, said } = build();
    const stranger = answer(signedIn('mallory', NOW));
    runner.answer = stranger;
    await watch.tick(NOW);
    for (const bad of [
      new Error('marker-runner'),
      { read: 'failed', strangers: [] },
      { read: 'ok' },
      null,
    ]) {
      runner.answer = bad;
      await expect(watch.tick(NOW + 5 * MINUTE)).resolves.toBe('not-read');
    }
    runner.answer = stranger;
    await expect(watch.tick(NOW + 10 * MINUTE)).resolves.toBe('nothing');
    expect(texts()).toHaveLength(1);
    expect(said.join(' ')).not.toMatch(/marker|mallory/);
  });

  it('a call that fails is made again, three times, and then left to the daily run', async () => {
    for (const status of [500, null]) {
      const { watch, runner, call, texts, store } = build({ status });
      runner.answer = answer(signedIn('mallory', NOW));
      const outcomes = [];
      for (let n = 0; n < 5; n += 1) outcomes.push(await watch.tick(NOW + n * 5 * MINUTE));
      expect(outcomes).toEqual(['failed', 'failed', 'failed', 'nothing', 'nothing']);
      expect(texts()).toHaveLength(3);
      const [notice] = Object.values(
        JSON.parse(store.get(SIGN_IN_STATE_KEY)!) as Record<string, { toldAt: string | null }>,
      );
      expect(notice!.toldAt).toBeNull();
      // A day later the three tries are forgotten.
      call.status = 200;
      runner.answer = answer(signedIn('mallory', NOW + 26 * HOUR));
      await expect(watch.tick(NOW + 26 * HOUR)).resolves.toBe('told');
    }
  });

  it('a second try that answers is a notice like any other', async () => {
    const { watch, runner, call, texts } = build({ status: 500 });
    runner.answer = answer(signedIn('mallory', NOW));
    await watch.tick(NOW);
    call.status = 200;
    await expect(watch.tick(NOW + 5 * MINUTE)).resolves.toBe('told');
    await expect(watch.tick(NOW + 10 * MINUTE)).resolves.toBe('nothing');
    expect(texts()).toHaveLength(2);
  });

  it('counts a sign-in whose date it cannot read', async () => {
    const { watch, runner } = build();
    runner.answer = answer({ account: 'mallory', at: 'never' });
    await expect(watch.tick(NOW)).resolves.toBe('told');
    await expect(watch.tick(NOW + 5 * MINUTE)).resolves.toBe('nothing');
    await expect(watch.tick(NOW + 25 * HOUR)).resolves.toBe('told');
  });

  it('forgets a notice after three days', async () => {
    const { watch, runner, store } = build();
    const kept = () => Object.keys(JSON.parse(store.get(SIGN_IN_STATE_KEY)!) as object).length;
    const tick = async (account: string, at: number) => {
      runner.answer = answer(signedIn(account, at));
      await expect(watch.tick(at)).resolves.toBe('told');
      return kept();
    };
    expect(await tick('mallory', NOW)).toBe(1);
    expect(await tick('root', NOW + 71 * HOUR)).toBe(2);
    expect(await tick('eve', NOW + 73 * HOUR)).toBe(2);
  });

  it('makes no call it could not remember', async () => {
    const { watch, runner, redis, texts } = build();
    runner.answer = answer(signedIn('mallory', NOW));
    redis.get.mockRejectedValueOnce(new Error('down'));
    await expect(watch.tick(NOW)).resolves.toBe('skipped');
    redis.set.mockRejectedValueOnce(new Error('full'));
    await expect(watch.tick(NOW)).resolves.toBe('skipped');
    expect(texts()).toEqual([]);
    await expect(watch.tick(NOW)).resolves.toBe('told');
  });

  it('nobody, and an agent that cannot be woken: no call, no read of the state', async () => {
    const quiet = build();
    await expect(quiet.watch.tick(NOW)).resolves.toBe('nothing');
    expect(quiet.redis.get).not.toHaveBeenCalled();
    const off = build({ configured: false });
    await expect(off.watch.tick(NOW)).resolves.toBe('off');
    expect(off.readRecent).not.toHaveBeenCalled();
  });
});

describe('in the 5-minute check', () => {
  it('looks on every tick, before the health read and even when that one fails', async () => {
    const { worker, collect, signIns } = makeDeps({ snapshot: healthy });
    collect.mockRejectedValueOnce(new Error('health is down'));
    await worker.tick(NOW).catch(() => undefined);
    await worker.tick(NOW + 5 * MINUTE);
    expect(signIns.tick.mock.calls).toEqual([[NOW], [NOW + 5 * MINUTE]]);
  });

  it('a look that throws does not stop the health check, and a stopping worker does not look', async () => {
    const { worker, collect, signIns } = makeDeps({
      snapshot: healthy,
      wakeEnv: { OPS_AGENT_WAKE_URL: 'https://fire.test', OPS_AGENT_WAKE_TOKEN: 't' },
    });
    signIns.tick.mockRejectedValueOnce(new Error('bug'));
    await worker.tick(NOW);
    expect(collect).toHaveBeenCalledOnce();
    const stopping = makeDeps({ snapshot: healthy, stopping: () => true });
    await stopping.worker.tick(NOW);
    expect(stopping.signIns.tick).not.toHaveBeenCalled();
  });
});
