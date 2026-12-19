import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { LicesService } from './lices.service';

/**
 * `createMany` (slice S4; ruling 1057 choice 6): Claude's draft adds four pistes to the Lyon Open,
 * after its last one, in the order Marie gave, in one insert, behind the editor bar.
 */

const EVENT = '22222222-2222-4222-8222-222222222222';
const orgs = { assertOrgRole: vi.fn() };

function run(pistes: SupabaseRow[]) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1' }] },
    lices: { rows: pistes, returning: (_row, index) => ({ id: `new-${index}` }) },
  });
  const service = new LicesService(db as never, orgs as never);
  const added = service.createMany(
    EVENT,
    [
      { name: ' Piste 5 ', colorHex: '#c0392b' },
      { name: 'Piste 6', colorHex: null },
    ],
    'user-1',
  );
  return { db, added };
}

beforeEach(() => {
  orgs.assertOrgRole.mockReset().mockResolvedValue(undefined);
});

describe('LicesService.createMany', () => {
  it("adds the pistes after the Event's last one, in the order given, in one insert", async () => {
    const { db, added } = run([
      { id: 'a', event_id: EVENT, name: 'Main Hall A', sort_order: 0 },
      { id: 'b', event_id: EVENT, name: 'Main Hall B', sort_order: 3 },
      { id: 'c', event_id: 'other-event', name: 'Elsewhere', sort_order: 9 },
    ]);

    expect(await added).toHaveLength(2);
    const writes = writesTo(db, 'lices');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.row).toEqual([
      { event_id: EVENT, name: 'Piste 5', color_hex: '#c0392b', sort_order: 4 },
      { event_id: EVENT, name: 'Piste 6', color_hex: null, sort_order: 5 },
    ]);
    // The last piste: the Event's only, by its highest sort order.
    expect(selectsFor(db.from, 'lices')).toEqual(['sort_order', '*']);
    expect(filtersFor(db.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(db.from, 'lices', 'order')).toEqual([['sort_order', { ascending: false }]]);
    expect(filtersFor(db.from, 'lices', 'limit')).toEqual([[1]]);
  });

  it('starts at 0 at an Event with no piste', async () => {
    const { db, added } = run([]);
    await added;
    const [write] = writesTo(db, 'lices');
    expect((write?.row as SupabaseRow[]).map((row) => row['sort_order'])).toEqual([0, 1]);
  });

  it('asks the editor bar of the Event, and adds nothing below it', async () => {
    orgs.assertOrgRole.mockRejectedValue(new ForbiddenException('Requires editor role or higher'));
    const { db, added } = run([]);

    await expect(added).rejects.toBeInstanceOf(ForbiddenException);
    expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'editor');
    expect(writesTo(db, 'lices')).toEqual([]);
  });
});
