// The monitor's test doubles: a real wake-up and a real ping over one in-memory Redis.
import { vi } from 'vitest';
import { DEFAULT_ALERT_SETTINGS } from '../modules/admin/dto/runtime-health.dto';
import { OpsAgentWake } from './ops-agent-wake';
import { RuntimeHealthMonitorWorker } from './runtime-health-monitor.worker';
import { WatcherPing } from './watcher-ping';

interface DepsOptions {
  settings?: Partial<typeof DEFAULT_ALERT_SETTINGS>;
  /** Is the database's API down? Asked at each read of the settings. */
  settingsDown?: () => boolean;
  snapshot: Record<string, { status: string }>;
  state?: Record<string, unknown> | null;
  stopping?: () => boolean;
  /** How long the worker has run, in seconds; an hour by default. */
  uptime?: () => number;
  /** The wake-up's keys; none by default (not configured). */
  wakeEnv?: Record<string, string>;
  /** The outside watcher's ping URL; none by default. */
  pingEnv?: Record<string, string>;
}

type FakeRedis = {
  get(k: string): Promise<string | null>;
  set(k: string, v: string): Promise<void>;
};

const quiet = { log: () => undefined, warn: () => undefined };

/** The real wake-up and ping, each over a fetch spy: `fire` and `pingFetch`. */
function agentWires(redis: FakeRedis, opts: DepsOptions) {
  const fire = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
  const pingFetch = vi.fn<typeof fetch>(async () => new Response('OK', { status: 200 }));
  const env = opts.wakeEnv ?? {};
  const wake = new OpsAgentWake({
    env,
    logger: quiet,
    redis,
    processRole: 'worker',
    fetchFn: fire,
  });
  const watcher = new WatcherPing({
    env: opts.pingEnv ?? {},
    logger: quiet,
    redis,
    fetchFn: pingFetch,
  });
  return { fire, pingFetch, wake, watcher };
}

export function makeDeps(opts: DepsOptions) {
  const store = new Map<string, string>();
  if (opts.state) store.set('runtime-health:alert-state', JSON.stringify(opts.state));
  const redis = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => void store.set(k, v),
    del: async (k: string) => void store.delete(k),
  };
  const mail = { sendNotification: vi.fn(async (_mail: { to: string }) => undefined) };
  const samples = { record: vi.fn(async () => true), prune: vi.fn(async () => 0) };
  const collect = vi.fn(async (_settings?: unknown) => ({
    checkedAt: 'now',
    overall: 'healthy',
    ...opts.snapshot,
  }));
  const { fire, pingFetch, wake, watcher } = agentWires(redis, opts);
  const signIns = { tick: vi.fn(async (_now: number) => 'nothing' as const) };
  const traffic = { tick: vi.fn(async (_now: number) => 'nothing' as const) };
  const worker = new RuntimeHealthMonitorWorker(
    { add: async () => undefined } as never, // queue (onModuleInit not exercised here)
    { collect } as never,
    {
      getSettings: async () => {
        if (opts.settingsDown?.()) throw new Error('the read of the settings: no code');
        return { ...DEFAULT_ALERT_SETTINGS, recipientEmails: ['ops@x.io'], ...opts.settings };
      },
    } as never,
    samples as never,
    mail as never,
    opts.stopping ?? (() => false),
    opts.uptime ?? (() => 3_600),
    wake,
    watcher,
    [signIns, traffic],
    redis as never,
  );
  return { worker, mail, store, samples, collect, fire, pingFetch, signIns, traffic };
}

export const healthy = {
  database: { status: 'healthy' },
  redis: { status: 'healthy' },
  queues: { status: 'healthy' },
  disk: { status: 'healthy' },
  photoStorage: { status: 'not_configured' },
  containers: { status: 'healthy' },
};
