import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { LicesService } from './lices.service';

/**
 * `LicesService.delete` (slice S4; ruling 1057 choice 3, review M1). Marie deletes Piste 3 of the
 * Lyon Open. A bout fought there keeps its piste: the delete is refused at every door, with its own
 * code. A bout not fought yet only loses its piste; a voided bout blocks nothing.
 */

const EVENT = '22222222-2222-4222-8222-222222222222';
const PISTE_3 = '11111111-1111-4111-8111-111111111111';
const orgs = { assertOrgRole: vi.fn() };

const bout = (status: string, startedAt: string | null = null, liceId = PISTE_3) => ({
  id: `bout-${status}-${startedAt ?? 'none'}-${liceId}`,
  lice_id: liceId,
  status,
  started_at: startedAt,
});

function run(bouts: SupabaseRow[]) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1' }] },
    lices: { rows: [{ id: PISTE_3, event_id: EVENT, name: 'Piste 3' }] },
    matches: { rows: bouts },
  });
  return { db, deleted: new LicesService(db as never, orgs as never).delete(PISTE_3, 'user-1') };
}

const REFUSAL = {
  code: 'lice_has_started_bouts',
  message:
    'A bout has been fought on this piste: it cannot be deleted, because its results name it.',
};

beforeEach(() => {
  orgs.assertOrgRole.mockReset().mockResolvedValue(undefined);
});

describe('LicesService.delete refuses a piste where a bout has been fought', () => {
  it.each([
    ['running', bout('running')],
    ['paused', bout('paused')],
    ['completed', bout('completed')],
    // `fought-match.ts`: a start time alone is a fought bout, whatever its status says.
    ['scheduled, with a start time', bout('scheduled', '2026-12-19T09:00:00Z')],
  ])('a bout %s: 409 in words, nothing deleted', async (_case, fought) => {
    const { db, deleted } = run([bout('scheduled'), fought]);

    const refused = await deleted.catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(REFUSAL);
    expect(writesTo(db, 'lices')).toEqual([]);
  });

  it('asks the editor bar first, and reads one fought bout of this piste at most', async () => {
    const { db, deleted } = run([bout('completed', '2026-12-19T09:00:00Z')]);
    await deleted.catch(() => undefined);

    expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'editor');
    expect(selectsFor(db.from, 'matches')).toEqual(['id']);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['lice_id', PISTE_3]]);
    expect(filtersFor(db.from, 'matches', 'neq')).toEqual([['status', 'voided']]);
    expect(filtersFor(db.from, 'matches', 'or')).toEqual([
      ['started_at.not.is.null,status.in.(running,paused,completed)'],
    ]);
    expect(filtersFor(db.from, 'matches', 'limit')).toEqual([[1]]);
  });
});

describe('LicesService.delete deletes a piste with no fought bout', () => {
  it.each([
    ['no bout', []],
    ['only scheduled bouts', [bout('scheduled'), bout('scheduled')]],
    // A voided bout may have run (`matches.service.ts`): it blocks nothing.
    ['a voided bout that ran', [bout('voided', '2026-12-19T09:00:00Z'), bout('scheduled')]],
    ['a fought bout on another piste', [bout('completed', '2026-12-19T09:00:00Z', 'piste-9')]],
  ])('%s', async (_case, bouts) => {
    const { db, deleted } = run(bouts);
    await deleted;

    const writes = writesTo(db, 'lices');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.op).toBe('delete');
    expect(scopedTo(writes[0], 'id')).toBe(PISTE_3);
  });
});
