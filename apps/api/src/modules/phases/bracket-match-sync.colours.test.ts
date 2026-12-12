import { describe, it, expect } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { seatSlotMatch } from './bracket-match-sync';

/**
 * Ruling 1398 in the fill's bout write (`seatSlotMatch` → `writeSides`): a bout that keeps its two
 * entrants keeps its colours (0294), a change of entrant writes them in slot order, and nobody is
 * left on both colours. `bracket-match-sync.test.ts` holds the same rule for `syncMatchToSlot`.
 */

/** `loadSlotMatch`'s read of a slot's live bout. */
const BOUT_READ =
  'id, status, started_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id';

/** The fill seats Ana red, Ivan blue on a bout that holds `held`. */
const ANA_V_IVAN = {
  red_registration_id: 'reg-ana',
  red_team_id: null,
  blue_registration_id: 'reg-ivan',
  blue_team_id: null,
};
const boutHolding = (held: Record<string, string | null>) =>
  mockSupabase({
    matches: {
      rows: [
        { id: 'm-1', bracket_slot_id: 'slot-1', status: 'scheduled', started_at: null, ...held },
      ],
    },
  });
/** The one read of each case: the slot's live bout, no other. */
const readOnce = (db: ReturnType<typeof boutHolding>) =>
  expect(selectsFor(db.from, 'matches')).toEqual([BOUT_READ]);

describe('seatSlotMatch keeps the colours of a bout whose two entrants stay (ruling 1398)', () => {
  it.each([
    ['in slot order', ANA_V_IVAN],
    [
      'with its colours swapped (0294)',
      { ...ANA_V_IVAN, red_registration_id: 'reg-ivan', blue_registration_id: 'reg-ana' },
    ],
  ])('writes nothing on a bout that holds the same two entrants %s', async (_, held) => {
    const db = boutHolding(held);
    await expect(seatSlotMatch(db.service as never, 'slot-1', ANA_V_IVAN, null)).resolves.toBe(
      false,
    );
    expect(db.writes).toEqual([]);
    readOnce(db);
  });

  it.each([
    ['in slot order (red Marc, blue Ivan)', 'reg-marc', 'reg-ivan'],
    ['with its colours swapped (red Marc, blue Ana)', 'reg-marc', 'reg-ana'],
  ])('writes both colours in slot order once one entrant changes, %s', async (_, red, blue) => {
    const db = boutHolding({ ...ANA_V_IVAN, red_registration_id: red, blue_registration_id: blue });
    await expect(seatSlotMatch(db.service as never, 'slot-1', ANA_V_IVAN, null)).resolves.toBe(
      true,
    );
    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([ANA_V_IVAN]);
    readOnce(db);
  });

  const redOnly = { red_registration_id: 'reg-ana', red_team_id: null };

  it('still writes a side seated alone (a play-in feeds the other), as before 1398', async () => {
    const db = boutHolding({ ...ANA_V_IVAN, blue_registration_id: null });
    await expect(seatSlotMatch(db.service as never, 'slot-1', redOnly, null)).resolves.toBe(false);
    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([redOnly]);
    readOnce(db);
  });

  /**
   * Marc placed Hana by hand on side B (fed by a play-in), then swapped the bout: red Hana, blue
   * Ana. A re-fill clears Hana from the slot and seats Ana red only. Base: `{ red Ana }` alone, so
   * Ana held both colours, a bout that takes a Start.
   */
  it('a side seated alone on a bout that holds her on the other colour clears that colour', async () => {
    const db = boutHolding({
      ...ANA_V_IVAN,
      red_registration_id: 'reg-hana',
      blue_registration_id: 'reg-ana',
    });
    await expect(seatSlotMatch(db.service as never, 'slot-1', redOnly, null)).resolves.toBe(true);
    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
      { ...redOnly, blue_registration_id: null, blue_team_id: null },
    ]);
    readOnce(db);
  });

  it('a bout made meanwhile by another writer, holding the same two teams swapped: no write', async () => {
    const teamsSeated = {
      red_registration_id: null,
      red_team_id: 'team-a',
      blue_registration_id: null,
      blue_team_id: 'team-d',
    };
    const madeMeanwhile = {
      id: 'm-other',
      status: 'scheduled',
      started_at: null,
      ...teamsSeated,
      red_team_id: 'team-d',
      blue_team_id: 'team-a',
    };
    const db = mockSupabase({
      matches: [
        { data: null, error: null },
        { data: null, error: { code: '23505', message: '' } },
        { data: madeMeanwhile, error: null },
      ],
    });
    const toMake = { bracket_slot_id: 'slot-1', ...teamsSeated };
    await expect(seatSlotMatch(db.service as never, 'slot-1', teamsSeated, toMake)).resolves.toBe(
      false,
    );
    expect(writesTo(db, 'matches').map((write) => write.op)).toEqual(['insert']);
    expect(selectsFor(db.from, 'matches')).toEqual([BOUT_READ, BOUT_READ]);
  });
});
