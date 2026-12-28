import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn(async (_mail: { to: string }) => ({ error: null })));
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return { emails: { send } };
  }),
}));

import { DEFAULT_ALERT_SETTINGS } from '../modules/admin/dto/runtime-health.dto';
import { RuntimeHealthAlertSettingsService } from '../modules/admin/runtime-health-alert-settings.service';
import { RuntimeHealthSamplesService } from '../modules/admin/runtime-health-samples.service';
import { AdminRuntimeHealthService } from '../modules/admin/runtime-health.service';
import { collectDb } from '../modules/admin/runtime-health/db-collector';
import { MailService } from '../modules/mail/mail.service';
import { RuntimeHealthMonitorWorker } from './runtime-health-monitor.worker';

/**
 * Sunday, 10:00. The database's API does not stop: it takes every request and answers none. A stopped
 * API was announced; this one held the monitor at its first read, and nobody was told.
 *
 * The real services, over an API that hangs. Redis answers, and holds the last settings read.
 */
let hangs: boolean;
/** A call that never settles, or one the database refuses at once. */
const call: object = new Proxy(
  {},
  {
    get: (_, name) =>
      name !== 'then'
        ? () => call
        : (answered: (value: unknown) => void) => {
            if (!hangs) answered({ data: null, error: { code: '57P03', message: 'down' } });
          },
  },
);
const supabase = { service: { from: () => call, rpc: () => call } } as never;

const health = () =>
  new AdminRuntimeHealthService(new RuntimeHealthAlertSettingsService(supabase), {
    collectDb: () => collectDb(supabase),
    collectRedis: async () => ({
      usedMemoryBytes: 1,
      maxMemoryBytes: 100,
      keys: 1,
      connectedClients: 1,
    }),
    collectQueues: async () => ({ totalWaiting: 0, totalFailed: 0, queues: [] }),
    collectDisk: async () => ({
      mountpoint: '/',
      sizeBytes: 100,
      usedBytes: 10,
      availBytes: 90,
      usePercent: 10,
    }),
    collectPhotoStorage: async () => ({ configured: false }),
    collectContainers: async () => ({
      configured: true,
      running: 15,
      total: 16,
      problems: [{ service: 'supabase-rest', state: 'unhealthy' }],
    }),
  } as never);

function monitor() {
  const kept = { ...DEFAULT_ALERT_SETTINGS, enabled: true, recipientEmails: ['ops@example.test'] };
  const store = new Map([['runtime-health:alert-settings', JSON.stringify(kept)]]);
  const config = { getOrThrow: () => 'key', get: (_: string, fallback?: string) => fallback };
  return new RuntimeHealthMonitorWorker(
    {} as never,
    health(),
    new RuntimeHealthAlertSettingsService(supabase),
    new RuntimeHealthSamplesService(supabase),
    new MailService(config as never, supabase),
    () => false,
    () => 3_600,
    { config: 'off', noteUnconfigured: async () => undefined } as never,
    { ping: async () => undefined } as never,
    [],
    {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
    } as never,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  send.mockClear();
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a database API that hangs', () => {
  it('is announced within a minute, and leaves no timer behind', async () => {
    hangs = true;
    const done = vi.fn();
    void monitor().tick(Date.now()).then(done);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(send.mock.calls.map(([mail]) => mail.to)).toEqual(['ops@example.test']);
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ ran: true, emailed: true }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is read as one that refuses: the same email, at once', async () => {
    hangs = false;
    const result = await monitor().tick(Date.now());

    expect(result).toMatchObject({ ran: true, emailed: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not hold the health page either: its tile says that the database did not answer', async () => {
    hangs = true;
    const page = health().collect();
    await vi.advanceTimersByTimeAsync(20_000);

    expect((await page).database).toEqual({
      status: 'unavailable',
      error: 'the call of admin_runtime_db_stats: no answer in 10000 ms',
    });
  });
});
