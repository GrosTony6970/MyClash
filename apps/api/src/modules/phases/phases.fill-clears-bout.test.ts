/**
 * A fill that leaves a seed empty clears that side on the slot's bout too (item 17, fault 2;
 * slice 10 Call 2). The slot write already clears the seed side; the bout write named only the
 * sides it knew, so the departed entrant stayed on the bout — and on a bout whose colours were
 * swapped (0294), the side that stayed was written over the other colour: one Fighter on both.
 * A side fed by a bout (`winner of …`) is never named. Each case says what the base answered.
 */
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  scopedTo,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { FOUR, seedingWorld, T } from './phases.seeding-out.fixtures';
import { seat, slotWrites } from './phases.seeding-writes.fixtures';

type World = ReturnType<typeof seedingWorld>;

/** The automatic re-fill, as `maybePopulateBracket` sends it after a Pool bout. */
const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
/** The organiser's "Auto-populate bracket". */
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });

/** Every update of the bouts, in order, each with the bout it scoped. */
const boutWrites = ({ db }: World) =>
  writesTo(db, 'matches')
    .filter((write) => write.op === 'update')
    .map((write) => [scopedTo(write, 'id'), write.row]);

/** One bout write naming both colours, the team columns cleared. */
const both = (boutId: string, red: string | null, blue: string | null) => [
  boutId,
  { red_registration_id: red, red_team_id: null, blue_registration_id: blue, blue_team_id: null },
];

/** The fill's answer for four with Dan out: seed 4 empty, Anna's bout waits with one side. */
const SEED_4_EMPTY = [seat('slot-1', 'anna', null), seat('slot-2', 'ben', 'chloe')];

/** Double elimination by rating, four for four, seated by the last fill; `out` withdrawn since. */
const fourOut = (out: Readonly<Record<string, 'withdrawn'>>, swapped?: readonly string[]) =>
  seedingWorld({
    type: 'double_elim',
    strategy: 'by-rating',
    noPools: true,
    size: 4,
    field: FOUR,
    stored: FOUR,
    out,
    swapped,
  });
const danOut = (swapped?: readonly string[]) => fourOut({ dan: 'withdrawn' }, swapped);

/** `loadSlotMatch`'s read of a slot's live bout. */
const BOUT_READ =
  'id, status, started_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id';

describe('a seed the fill leaves empty is cleared on its bout', () => {
  it('double elimination, Dan withdrawn (1354 moves nobody): R1P1 Anna v nobody', async () => {
    const world = danOut();
    await button(world);
    expect(slotWrites(world.db)).toEqual(SEED_4_EMPTY);
    // Base: m-1 { red Anna } only, Dan left blue on a bout whose slot no longer holds him. Ben v
    // Chloé keeps its two entrants: no write (ruling 1398).
    expect(boutWrites(world)).toEqual([both('m-1', 'anna', null)]);
  });

  it('the same bout with its colours swapped (red Dan, blue Anna): Anna red, nobody blue', async () => {
    const world = danOut(['slot-1']);
    await button(world);
    expect(slotWrites(world.db)).toEqual(SEED_4_EMPTY);
    // Base: m-1 { red Anna } with no blue key: blue Anna left, so Anna held both colours. Ben v
    // Chloé: no write (ruling 1398).
    expect(boutWrites(world)).toEqual([both('m-1', 'anna', null)]);
  });

  it('the swapped bout, Anna withdrawn instead (she held blue): Ben red, nobody blue', async () => {
    const world = fourOut({ anna: 'withdrawn' }, ['slot-1']);
    await button(world);
    // Ben 1 … Dan 3, seed 4 empty: Dan leaves slot-1 for slot-2.
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'ben', null),
      seat('slot-2', 'chloe', 'dan'),
    ]);
    // Base: m-1 { red Ben } only, blue Anna left: an out Fighter still on the bout.
    expect(boutWrites(world)).toEqual([both('m-1', 'ben', null), both('m-2', 'chloe', 'dan')]);
  });

  it('seeds 3 and 4 emptied, R1P2 swapped (red Chloé, blue Ben): Ben red, nobody blue', async () => {
    const world = fourOut({ chloe: 'withdrawn', dan: 'withdrawn' }, ['slot-2']);
    await button(world);
    // Side A holds the lower seed (slot-2 is seed 2 v seed 3), so it never empties while side B
    // keeps someone: the emptied seed 3 is side B.
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', null),
      seat('slot-2', 'ben', null),
    ]);
    // Base: m-2 { red Ben } only, blue Ben left: Ben held both colours, Chloé neither.
    expect(boutWrites(world)).toEqual([both('m-1', 'anna', null), both('m-2', 'ben', null)]);
  });

  it('a slot whose two seeds both empty: one read of its bout, one write that clears it', async () => {
    const world = fourOut({ ben: 'withdrawn', chloe: 'withdrawn', dan: 'withdrawn' });
    await button(world);
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', null),
      seat('slot-2', null, null),
    ]);
    // Each slot: its write, its bout read, its bout's write. Base: slot-2 wrote its slot only.
    const eachSlot = ['bracket_slots', 'matches', 'matches'];
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the bracket
      'bracket_slots', // its first-round slots
      'matches', // a first-round bout started?
      'phases', // the Pool phase (none)
      // The field and its ratings, as the base.
      'registrations',
      'tournaments',
      'registrations',
      'registrations',
      'phases', // the config, written first
      ...eachSlot,
      ...eachSlot,
      'audit_log',
    ]);
    expect(selectsFor(world.db.from, 'matches')).toEqual([
      'id, bracket_slot_id, status',
      BOUT_READ,
      BOUT_READ,
    ]);
    expect(filtersFor(world.db.from, 'matches', 'eq')).toEqual([
      ['bracket_slot_id', 'slot-1'],
      ['id', 'm-1'],
      ['bracket_slot_id', 'slot-2'],
      ['id', 'm-2'],
    ]);
    expect(boutWrites(world)).toEqual([both('m-1', 'anna', null), both('m-2', null, null)]);
  });

  it('a team Tournament, Dan’s team in no Pool row now: R1P1 team Anna v nobody', async () => {
    const world = seedingWorld({
      kind: 'team',
      size: 4,
      stored: FOUR,
      field: ['anna', 'ben', 'chloe'],
    });
    await refill(world);
    const teams = (boutId: string, red: string | null, blue: string | null) => [
      boutId,
      {
        red_registration_id: null,
        red_team_id: red,
        blue_registration_id: null,
        blue_team_id: blue,
      },
    ];
    // Base: m-1 { red team Anna } only, team Dan kept blue. Ben v Chloé: no write (ruling 1398).
    expect(boutWrites(world)).toEqual([teams('m-1', 'anna', null)]);
  });
});

/**
 * Ruling 1398: Marc swapped the colours of a first-round bout before it started (0294); a Pool bout
 * is corrected and the bracket fills again. Where the bout keeps its two entrants, in either colour
 * order, the fill writes nothing on it: the swap stays. Only a change of entrant writes the colours,
 * in slot order (S1's rule). Each case says what the base answered.
 */
describe('a bout whose two entrants stay keeps its colours (ruling 1398)', () => {
  /** A bracket of 4 seated Anna v Dan, Ben v Chloé, Anna's bout swapped (red Dan, blue Anna). */
  const swappedFour = (field: readonly string[], kind?: 'team') =>
    seedingWorld({ kind, size: 4, stored: FOUR, field, swapped: ['slot-1'] });
  /** A Pool bout corrected: Eve now ranks 4th, above Dan. */
  const EVE_ABOVE_DAN = ['anna', 'ben', 'chloe', 'eve', 'dan'];

  it.each([
    ['the automatic re-fill', refill],
    ['the organiser’s button', button],
  ])('%s, the same four: no bout write, Dan keeps red', async (_, fill) => {
    const world = swappedFour(FOUR);
    await expect(fill(world)).resolves.toMatchObject({ moved: false });
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', 'dan'),
      seat('slot-2', 'ben', 'chloe'),
    ]);
    // Base: m-1 { red Anna, blue Dan } and m-2 { Ben, Chloé } written: the swap undone, silently.
    expect(writesTo(world.db, 'matches')).toEqual([]);
    // One read of each slot's bout, as the base; no bout scoped by its id.
    expect(selectsFor(world.db.from, 'matches')).toEqual([
      'id, bracket_slot_id, status',
      BOUT_READ,
      BOUT_READ,
    ]);
    expect(filtersFor(world.db.from, 'matches', 'eq')).toEqual([
      ['bracket_slot_id', 'slot-1'],
      ['bracket_slot_id', 'slot-2'],
    ]);
  });

  it.each([
    ['the automatic re-fill', refill],
    ['the organiser’s button', button],
  ])('%s, Eve now above Dan: the swapped bout takes Anna red, Eve blue', async (_, fill) => {
    const world = swappedFour(EVE_ABOVE_DAN);
    await expect(fill(world)).resolves.toMatchObject({ moved: true });
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', 'eve'),
      seat('slot-2', 'ben', 'chloe'),
    ]);
    // Base: the same m-1 write, and m-2 { Ben, Chloé } written again.
    expect(boutWrites(world)).toEqual([both('m-1', 'anna', 'eve')]);
  });

  /** One bout write of a team bracket: the team columns, the Registration ones cleared. */
  const teams = (boutId: string, red: string | null, blue: string | null) => [
    boutId,
    { red_registration_id: null, red_team_id: red, blue_registration_id: null, blue_team_id: blue },
  ];

  it('a team Tournament, the same four: no bout write, team Dan keeps red', async () => {
    const world = swappedFour(FOUR, 'team');
    await expect(refill(world)).resolves.toMatchObject({ moved: false });
    // Base: m-1 { red team Anna, blue team Dan } and m-2 { Ben, Chloé } written.
    expect(writesTo(world.db, 'matches')).toEqual([]);
  });

  it('a team Tournament, team Eve now above team Dan: team Anna red, team Eve blue', async () => {
    const world = swappedFour(EVE_ABOVE_DAN, 'team');
    await expect(refill(world)).resolves.toMatchObject({ moved: true });
    // Base: the same m-1 write, and m-2 { Ben, Chloé } written again.
    expect(boutWrites(world)).toEqual([teams('m-1', 'anna', 'eve')]);
  });
});

describe('a side fed by a bout is never named', () => {
  it('a bracket of 10, Chloé out: R1P1 and R1P3 name red only (side B waits on a play-in)', async () => {
    const world = seedingWorld({ size: 10, out: { chloe: 'withdrawn' } });
    await refill(world);
    const redOnly = (boutId: string, red: string) => [
      boutId,
      { red_registration_id: red, red_team_id: null },
    ];
    // As the base. In plan order: R0P1, R0P2, then R1P1 … R1P4.
    expect(boutWrites(world)).toEqual([
      both('m-r0-1', 'hana', 'karl'),
      both('m-r0-2', 'ivan', 'jade'),
      redOnly('m-1', 'anna'),
      both('m-2', 'eve', 'fanny'),
      redOnly('m-3', 'ben'),
      both('m-4', 'dan', 'gus'),
    ]);
  });
});
