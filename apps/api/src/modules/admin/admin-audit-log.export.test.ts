import { expect, it, vi } from 'vitest';
import { AdminAuditLogService } from './admin-audit-log.service';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const fromMock = vi.fn();
const service = new AdminAuditLogService({ service: { from: fromMock } } as never, {} as never);

/** Every step answers the chain, and the chain answers `result`. */
function makeAwaitableChain(result: { data: unknown; error: unknown }) {
  const chain = Promise.resolve(result) as unknown as Record<string, ReturnType<typeof vi.fn>>;
  for (const method of ['select', 'eq', 'gte', 'lt', 'order', 'limit', 'insert'])
    chain[method] = vi.fn(() => chain);
  return chain as Record<'eq' | 'gte' | 'lt' | 'limit' | 'insert', ReturnType<typeof vi.fn>>;
}

it('exports filtered rows as escaped CSV capped at 5000 rows', async () => {
  const chain = makeAwaitableChain({
    data: [
      {
        created_at: '2026-05-03T10:00:00.000Z',
        actor_user_id: 'actor,1',
        action: 'feature_flag.upsert',
        entity_type: 'feature_flag',
        entity_id: 'flag"one',
        payload_json: { text: 'line\nbreak' },
      },
    ],
    error: null,
  });
  fromMock.mockReturnValue(chain);

  const csv = await service.exportCsv(
    {
      action: 'feature_flag.upsert',
      entityType: 'feature_flag',
      from: '2026-05-03',
      to: '2026-05-03',
      timezone: 'Europe/Paris',
    },
    ACTOR,
  );

  expect(chain.gte).toHaveBeenCalledWith('created_at', '2026-05-02T22:00:00.000Z');
  expect(chain.lt).toHaveBeenCalledWith('created_at', '2026-05-03T22:00:00.000Z');
  expect(chain.eq).toHaveBeenCalledWith('action', 'feature_flag.upsert');
  expect(chain.eq).toHaveBeenCalledWith('entity_type', 'feature_flag');
  expect(chain.limit).toHaveBeenCalledWith(5000);
  // The file holds personal data: who took it, with which filters, is in the log too.
  expect(chain.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      actor_user_id: ACTOR,
      action: 'audit_log.export',
      payload_json: {
        rows: 1,
        filters: expect.objectContaining({ from: '2026-05-03', action: 'feature_flag.upsert' }),
      },
    }),
  );
  // Unchanged on purpose: the export stays id-only, so a downloaded file
  // carries no more identity than it did before.
  expect(csv).toBe(
    [
      'created_at,actor_user_id,action,entity_type,entity_id,payload_json',
      '2026-05-03T10:00:00.000Z,"actor,1",feature_flag.upsert,feature_flag,"flag""one","{""text"":""line\\nbreak""}"',
    ].join('\n'),
  );
});
