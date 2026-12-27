import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ALERT_SETTINGS } from '../modules/admin/dto/runtime-health.dto';
import { healthy, makeDeps } from './runtime-health-monitor.fixtures';

const KEPT_KEY = 'runtime-health:alert-settings';
const apiDead = {
  ...healthy,
  database: { status: 'unavailable' },
  containers: { status: 'critical', problems: [{ service: 'supabase-rest', state: 'exited' }] },
};

/** The alert settings live behind the API whose stop the monitor must announce. */
describe('the alert still has its recipients when the settings cannot be read', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('the API stops between two ticks: the second one emails the recipients of the first', async () => {
    let down = false;
    const now = Date.now();
    const { worker, mail, collect } = makeDeps({
      snapshot: healthy,
      settings: { recipientEmails: ['a@example.test', 'b@example.test'], cooldownMinutes: 10 },
      settingsDown: () => down,
    });
    await worker.tick(now);
    down = true;
    collect.mockResolvedValue({ checkedAt: 'now', overall: 'critical', ...apiDead });

    const result = await worker.tick(now + 20 * 60_000);

    expect(result.emailed).toBe(true);
    expect(mail.sendNotification.mock.calls.map(([sent]) => sent.to)).toEqual([
      'a@example.test',
      'b@example.test',
    ]);
    // The health read is judged by the same settings: it does not ask the dead API for its own.
    expect(collect).toHaveBeenLastCalledWith(expect.objectContaining({ cooldownMinutes: 10 }));
  });

  it('a worker started after the stop emails them too: they are kept outside its memory', async () => {
    const { worker, mail, store } = makeDeps({ snapshot: apiDead, settingsDown: () => true });
    store.set(
      KEPT_KEY,
      JSON.stringify({ ...DEFAULT_ALERT_SETTINGS, recipientEmails: ['ops@example.test'] }),
    );
    expect((await worker.tick(Date.now())).emailed).toBe(true);
    expect(mail.sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'ops@example.test' }),
    );
  });

  it('a recipient the operator removed is not kept', async () => {
    const { worker, store } = makeDeps({ snapshot: healthy, settings: { recipientEmails: [] } });
    store.set(KEPT_KEY, JSON.stringify({ recipientEmails: ['old@example.test'] }));
    await worker.tick(Date.now());
    expect(JSON.parse(store.get(KEPT_KEY)!).recipientEmails).toEqual([]);
  });

  it('one refused address does not cost the others their email', async () => {
    const { worker, mail } = makeDeps({
      snapshot: apiDead,
      settings: { recipientEmails: ['bad@example.test', 'ops@example.test'] },
    });
    mail.sendNotification.mockRejectedValueOnce(new Error('refused'));
    expect((await worker.tick(Date.now())).emailed).toBe(true);
    expect(mail.sendNotification).toHaveBeenCalledTimes(2);
  });

  it('an alert that reached nobody is sent at the next tick, inside the cooldown', async () => {
    const now = Date.now();
    const { worker, mail } = makeDeps({
      snapshot: apiDead,
      // Another alert went out an hour ago.
      state: { lastCriticalKeys: ['disk'], lastEmailedAt: now - 3_600_000, lastCheckedAt: 0 },
    });
    mail.sendNotification.mockRejectedValueOnce(new Error('refused'));
    expect((await worker.tick(now)).emailed).toBe(false);
    expect((await worker.tick(now + 300_000)).emailed).toBe(true);
    expect((await worker.tick(now + 600_000)).emailed).toBe(false);
  });

  it('nothing kept: no email, and the log says so', async () => {
    const { worker, mail } = makeDeps({ snapshot: apiDead, settingsDown: () => true });
    expect((await worker.tick(Date.now())).emailed).toBe(false);
    expect(mail.sendNotification).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('none kept'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No recipient'));
  });
});
