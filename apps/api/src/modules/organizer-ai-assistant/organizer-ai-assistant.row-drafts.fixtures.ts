/**
 * The world of Claude's row drafts in the draft engine (slices S4, S5): the Lyon Open, its drafts,
 * its pistes as each read finds them. Split out of `organizer-ai-assistant.lice-drafts.test.ts`
 * when it neared the 400-line cap, so the piste, rename and Tournament draft tests share one copy.
 * Test-only: `apps/api/tsconfig.build.json` lists it by path. It imports vitest.
 */
import { expect } from 'vitest';
import {
  mockSupabase,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { LICE_1, LICE_2, mockSupabaseFrom, service } from './organizer-ai-assistant.harness';

export const EVENT = 'event-1';
export const DRAFTS = 'organizer_ai_assistant_drafts';

/** A ready draft of `type` holding `actions`. */
export const draftRow = (type: string, actions: unknown[]): SupabaseRow => ({
  id: 'draft-1',
  event_id: EVENT,
  draft_type: type,
  status: 'ready',
  applied_at: null,
  source: 'mcp',
  proposed_actions_json: actions,
  updated_at: '2026-12-19T09:00:00.000Z',
  events: { organization_id: 'org-1' },
});

/** The Lyon Open's pistes as a read finds them, and another Event's. */
export const piste = (name: string, id = LICE_1, eventId = EVENT): SupabaseRow => ({
  id,
  event_id: eventId,
  name,
  sort_order: 0,
});
export const LYON_PISTES = [piste('Piste 1'), piste('Piste 5', LICE_2, 'event-2')];

/**
 * The tables; `lices` answers each read in turn from `pisteReads` (the last one again once they
 * run out): pistes that change between two reads.
 */
export function seeded(drafts: SupabaseRow[], ...pisteReads: SupabaseRow[][]) {
  return seededWith({}, drafts, ...pisteReads);
}

/** `seeded`, with `tables` added to its tables or in place of one. */
export function seededWith(
  tables: Record<string, TableSeed>,
  drafts: SupabaseRow[],
  ...pisteReads: SupabaseRow[][]
) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open' }] },
    [DRAFTS]: { rows: drafts, returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
    tournaments: { rows: [] },
    matches: { rows: [] },
    pools: { rows: [] },
    event_referees: { rows: [] },
    ...tables,
  });
  const liceReads = (pisteReads.length > 0 ? pisteReads : [LYON_PISTES]).map((rows) =>
    mockSupabase({ lices: { rows } }),
  );
  let reads = 0;
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table !== 'lices') return db.from(table);
    return liceReads[Math.min(reads++, liceReads.length - 1)]!.from(table);
  });
  return { ...db, liceReads };
}

/** The errors a draft of `action` from Claude was saved with; `tables` as `seededWith` takes them. */
export async function savedErrors(
  action: Record<string, unknown>,
  tables: Record<string, TableSeed> = {},
): Promise<string[]> {
  const db = seededWith(tables, []);
  const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
    source: 'mcp',
  });
  expect(draft.status).toBe('failed');
  expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({ status: 'failed' });
  return (draft.validationState as { errors: string[] }).errors;
}
