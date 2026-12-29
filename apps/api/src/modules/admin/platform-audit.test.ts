import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { DEFAULT_ALERT_SETTINGS } from './dto/runtime-health.dto';
import { PlatformAIKeysController } from './platform-ai-keys.controller';
import { PlatformAISettingsController } from './platform-ai-settings.controller';
import { AdminQueryErrorsService } from './query-errors.service';
import { RuntimeHealthAlertSettingsService } from './runtime-health-alert-settings.service';

/** What the console changed for the whole platform, and left no trace of. */
const ACTOR = '11111111-1111-4111-8111-111111111111';
const req = { actorUserId: ACTOR } as never;

const rowsOf = (db: ReturnType<typeof mockSupabase>) =>
  writesTo(db, 'audit_log').map((write) => write.row as Record<string, unknown>);

describe('the platform AI keys', () => {
  const SECRET = 'sk-this-is-the-secret';
  const key = { id: 'k-1', provider: 'openai', label: 'Main' };
  const doors: Array<[string, (c: PlatformAIKeysController) => Promise<unknown>, object]> = [
    [
      'platform_ai_key.create',
      (c) => c.create({ label: 'Main', provider: 'openai', apiKey: SECRET } as never, req),
      { provider: 'openai', label: 'Main' },
    ],
    [
      'platform_ai_key.update',
      (c) => c.update('k-1', { label: 'Spare', apiKey: SECRET } as never, req),
      { label: 'Spare', secretReplaced: true },
    ],
    ['platform_ai_key.delete', (c) => c.remove('k-1', req), {}],
    ['platform_ai_key.activate', (c) => c.activate('k-1', req), {}],
  ];

  it.each(doors)(
    '%s says who and which key, and never the secret',
    async (action, act, payload) => {
      const db = mockSupabase({ audit_log: { rows: [] } });
      const settings = {
        createKey: vi.fn(async () => key),
        updateKey: vi.fn(async () => key),
        deleteKey: vi.fn(async () => undefined),
        activateKey: vi.fn(async () => undefined),
        listKeys: vi.fn(async () => []),
      };
      await act(new PlatformAIKeysController(settings as never, {} as never, db as never));

      expect(rowsOf(db)).toEqual([
        expect.objectContaining({
          actor_user_id: ACTOR,
          action,
          entity_type: 'platform_ai_key',
          entity_id: 'k-1',
          payload_json: payload,
        }),
      ]);
      expect(JSON.stringify(rowsOf(db))).not.toContain(SECRET);
    },
  );

  it('writes no row for a change that was refused', async () => {
    const db = mockSupabase({ audit_log: { rows: [] } });
    const settings = { deleteKey: vi.fn().mockRejectedValue(new Error('no such key')) };
    const controller = new PlatformAIKeysController(settings as never, {} as never, db as never);
    await expect(controller.remove('k-1', req)).rejects.toThrow('no such key');
    expect(rowsOf(db)).toEqual([]);
  });
});

it('the platform AI ceiling: who, and the new one', async () => {
  const db = mockSupabase({ audit_log: { rows: [] } });
  const saved = { monthlyBudgetEur: 50, spentMtdEur: 3, updatedAt: null };
  const settings = { saveBudget: vi.fn(async () => saved) };
  const controller = new PlatformAISettingsController(settings as never, {} as never, db as never);
  expect(await controller.setBudget({ monthlyBudgetEur: 50 } as never, req)).toEqual(saved);
  expect(rowsOf(db)).toEqual([
    expect.objectContaining({
      actor_user_id: ACTOR,
      action: 'platform_ai_budget.update',
      payload_json: { monthlyBudgetEur: 50 },
    }),
  ]);
});

it('the alerts switched off: who, and that they were on', async () => {
  const db = mockSupabase({
    audit_log: { rows: [] },
    runtime_health_alert_settings: {
      rows: [
        {
          setting_key: 'default',
          enabled: true,
          recipient_emails: ['one@example.test', 'two@example.test'],
        },
      ],
    },
  });
  await new RuntimeHealthAlertSettingsService(db as never).updateSettings(
    { enabled: false, recipientEmails: ['one@example.test'] },
    ACTOR,
  );
  expect(DEFAULT_ALERT_SETTINGS.recipientEmails).toEqual([]);
  expect(rowsOf(db)).toEqual([
    expect.objectContaining({
      actor_user_id: ACTOR,
      action: 'runtime_health_alerts.update',
      payload_json: { enabled: false, wasEnabled: true, recipients: 1, recipientsBefore: 2 },
    }),
  ]);
});

it('a tripped query silenced: who, and which', async () => {
  const db = mockSupabase({
    audit_log: { rows: [] },
    query_error_events: { rows: [{ id: 'q-1', resolved_at: null }] },
  });
  await new AdminQueryErrorsService(db as never).resolve('q-1', ACTOR);
  expect(rowsOf(db)).toEqual([
    expect.objectContaining({
      actor_user_id: ACTOR,
      action: 'query_error.resolve',
      entity_id: 'q-1',
    }),
  ]);
});
