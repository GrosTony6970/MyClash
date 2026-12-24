// Ops dashboard slice 8 (rulings 1635, 1639, 1640): a strain of the server wakes the ops agent within
// minutes, once, and a read or a call that fails loses nothing.
import { describe, expect, it, vi } from 'vitest';
import { TRAFFIC_STATE_KEY, wasTold } from '../modules/admin/runtime-health/traffic-state';
import { healthy, makeDeps } from './runtime-health-monitor.fixtures';
import { TrafficWatch } from './traffic-watch';

/** Saturday 10:30 in Paris, when the server starts to struggle. */
const START = Date.parse('2026-12-19T09:30:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (at: number) => new Date(at).toISOString();
const strain = (from: number, to: number) => ({
  strain: { from: iso(from), to: iso(to), minutes: 12, reasons: ['processor'] },
});

function build({ config = 'configured' as const, status = 200 as number | null } = {}) {
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  };
  const runner = { answer: { strain: null } as unknown };
  const reply = { status };
  const call = vi.fn(async (_text: string) => reply.status);
  const said: string[] = [];
  const readNow = vi.fn(async () => {
    if (runner.answer instanceof Error) throw runner.answer;
    return runner.answer;
  });
  const watch = new TrafficWatch({
    wake: { config, call },
    readNow,
    redis,
    logger: { warn: (line) => void said.push(line) },
  });
  return { watch, runner, reply, call, store, redis, readNow, said };
}

describe('a strain of the server', () => {
  it('wakes the ops agent once, however long it lasts', async () => {
    const { watch, runner, call, store } = build();
    await expect(watch.tick(START + 5 * MINUTE)).resolves.toBe('nothing');
    const outcomes = [];
    for (let at = 11; at < 6 * 60; at += 5) {
      runner.answer = strain(START, START + at * MINUTE);
      outcomes.push(await watch.tick(START + at * MINUTE));
    }
    expect(outcomes[0]).toBe('told');
    expect(new Set(outcomes.slice(1))).toEqual(new Set(['nothing']));
    expect(call.mock.calls).toEqual([['alert traffic']]);
    expect(Object.keys(JSON.parse(store.get(TRAFFIC_STATE_KEY)!) as object)).toEqual([iso(START)]);
  });

  it('a second one within 3 hours is silent, until it still lasts 3 hours after the alarm', async () => {
    const { watch, runner, call } = build();
    runner.answer = strain(START, START + 11 * MINUTE);
    await watch.tick(START + 11 * MINUTE);
    const again = START + 2 * HOUR;
    for (const [to, outcome] of [
      [START + 2.5 * HOUR, 'nothing'],
      [START + 3 * HOUR + 10 * MINUTE, 'nothing'],
      [START + 3 * HOUR + 11 * MINUTE, 'told'],
      [START + 5 * HOUR, 'nothing'],
    ] as const) {
      runner.answer = strain(again, to);
      await expect(watch.tick(to)).resolves.toBe(outcome);
    }
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('a second one that ends within the 3 hours was not told: the daily email says it', async () => {
    const { watch, runner, call, store } = build();
    runner.answer = strain(START, START + 11 * MINUTE);
    await watch.tick(START + 11 * MINUTE);
    const second = START + 90 * MINUTE;
    runner.answer = strain(second, second + 50 * MINUTE);
    await expect(watch.tick(second + 50 * MINUTE)).resolves.toBe('nothing');
    expect(call).toHaveBeenCalledOnce();
    const state = JSON.parse(store.get(TRAFFIC_STATE_KEY)!) as never;
    expect([wasTold(state, iso(START)), wasTold(state, iso(second))]).toEqual([true, false]);
  });

  it('a call that fails is made again, three times, and then left to the daily run', async () => {
    for (const status of [500, null]) {
      const { watch, runner, call } = build({ status });
      runner.answer = strain(START, START + 11 * MINUTE);
      const outcomes = [];
      for (let n = 0; n < 5; n += 1) outcomes.push(await watch.tick(START + (11 + n * 5) * MINUTE));
      expect(outcomes).toEqual(['failed', 'failed', 'failed', 'nothing', 'nothing']);
      expect(call).toHaveBeenCalledTimes(3);
    }
  });

  it('not read: nobody is woken, nothing is forgotten, and no text of the error is logged', async () => {
    const { watch, runner, call, said } = build();
    runner.answer = strain(START, START + 11 * MINUTE);
    await watch.tick(START + 11 * MINUTE);
    const bad = [new Error('marker-runner'), null, {}, { strain: { from: 'marker', to: 'x' } }];
    for (const answer of bad) {
      runner.answer = answer;
      await expect(watch.tick(START + 16 * MINUTE)).resolves.toBe('not-read');
    }
    runner.answer = strain(START, START + 20 * MINUTE);
    await expect(watch.tick(START + 21 * MINUTE)).resolves.toBe('nothing');
    expect(call).toHaveBeenCalledOnce();
    expect(said).toHaveLength(bad.length);
    expect(said.join(' ')).not.toContain('marker');
  });

  it('an agent that cannot be woken: the runner is not even asked', async () => {
    const { watch, readNow } = build({ config: 'not_configured' as never });
    await expect(watch.tick(START)).resolves.toBe('off');
    expect(readNow).not.toHaveBeenCalled();
  });
});

describe('told of a strain', () => {
  const at = (time: number | null) => ({
    toldAt: time === null ? null : iso(time),
    tries: 0,
    triedAt: '',
  });
  const morning = iso(START);

  it('is of that strain alone: a silent one, and one whose call failed, are left to the email', () => {
    expect(wasTold({ [morning]: at(START + 11 * MINUTE) }, morning)).toBe(true);
    expect(wasTold({ [morning]: at(null) }, morning)).toBe(false);
    // The alarm of another strain, just before or just after, tells nothing of this one.
    expect(wasTold({ [iso(START - HOUR)]: at(START - HOUR / 2) }, morning)).toBe(false);
    expect(wasTold({ [iso(START + HOUR)]: at(START + HOUR) }, morning)).toBe(false);
  });
});

describe('in the 5-minute check', () => {
  it('looks on every tick, whatever the sign-ins and the health read do', async () => {
    const { worker, collect, signIns, traffic } = makeDeps({ snapshot: healthy });
    signIns.tick.mockRejectedValueOnce(new Error('bug'));
    collect.mockRejectedValueOnce(new Error('health is down'));
    await worker.tick(START).catch(() => undefined);
    expect(traffic.tick.mock.calls).toEqual([[START]]);
  });

  it('a look that throws does not stop the health check', async () => {
    const { worker, collect, traffic } = makeDeps({
      snapshot: healthy,
      wakeEnv: { OPS_AGENT_WAKE_URL: 'https://fire.test', OPS_AGENT_WAKE_TOKEN: 't' },
    });
    traffic.tick.mockRejectedValueOnce(new Error('bug'));
    await worker.tick(START);
    expect(collect).toHaveBeenCalledOnce();
  });
});
