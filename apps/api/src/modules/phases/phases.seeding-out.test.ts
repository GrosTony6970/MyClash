/**
 * A bracket filled by Pool rank while a Fighter is out (slice 8, D5; rulings 1342, 1351, 1354,
 * 1364; Call 90): an out Fighter gives her seat only when a Fighter still in can take it; the
 * seats keep the rank order; the automatic re-fill keeps a seated out Fighter, the organiser's
 * button and the reseed do not; a double-elimination bracket moves nobody; one out before the
 * bracket was made gives her seat first (ruling 1365). Each case where the base answered otherwise
 * says what it answered.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import {
  BEFORE_MADE,
  FIELD,
  FOUR,
  r1Slots,
  seedingWorld,
  T,
  without,
} from './phases.seeding-out.fixtures';
import {
  ANNA_REPLACED,
  BASE_4,
  BASE_8,
  BEN_REPLACED,
  CHLOE_REPLACED,
  seat,
  slotsAfter,
  slotWrites,
} from './phases.seeding-writes.fixtures';

type World = ReturnType<typeof seedingWorld>;

/** The automatic re-fill, as `maybePopulateBracket` sends it after a Pool bout. */
const refill = ({ service }: World, dto = {}) =>
  service.populateBracket(T, dto, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
/** The organiser's "Auto-populate bracket". */
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
/** "Re-seed by Pool rank". */
const reseed = ({ service }: World) =>
  service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'by-pool-rank' });

describe('the fill gives an out Fighter’s seat to a Fighter still in (ruling 1364)', () => {
  it('12 for a bracket of 8, Chloé (3rd) withdrawn: Ivan (9th) seated, every seed below her up one', async () => {
    const world = seedingWorld({ size: 8, out: { chloe: 'withdrawn' } });
    await refill(world);
    // Base: BASE_8, Chloé at seed 3 and Ivan out of the bracket.
    expect(slotWrites(world.db)).toEqual(CHLOE_REPLACED);
  });

  it('4 for a bracket of 4, Anna (1st) withdrawn: nobody can replace her, she keeps seed 1', async () => {
    const world = seedingWorld({ size: 4, field: FOUR, out: { anna: 'withdrawn' } });
    await refill(world);
    // As the base: R1P1 Anna v Dan. Not a bye at seed 4, not Anna at seed 4.
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('a Disqualified Fighter gives her seat as a Withdrawn one does', async () => {
    const world = seedingWorld({ size: 8, out: { chloe: 'disqualified' } });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(CHLOE_REPLACED);
  });

  it('nobody out: the base’s plan', async () => {
    const world = seedingWorld({ size: 8 });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(BASE_8);
  });
});

describe('ruling 1365: out before the bracket was made gives the seat first', () => {
  it('9 for a bracket of 8, Anna (1st) out before it was made, Ben (2nd) since: Ben keeps the one seat', async () => {
    const world = seedingWorld({
      size: 8,
      field: FIELD.slice(0, 9),
      out: { anna: 'withdrawn', ben: 'withdrawn' },
      outSince: { anna: BEFORE_MADE },
    });
    await refill(world);
    // By rank alone (D5): BEN_REPLACED, Anna at seed 1.
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED);
  });

  it.each([
    ['12 for 8, Chloé', 12, 8, 'chloe', CHLOE_REPLACED],
    ['4 for 4, Anna', 4, 4, 'anna', BASE_4],
  ] as const)(
    'one out only (%s) before it was made: the answer of one out since',
    async (...story) => {
      const [, registered, size, name, plan] = story;
      const world = seedingWorld({
        size,
        field: FIELD.slice(0, registered),
        out: { [name]: 'withdrawn' },
        outSince: { [name]: BEFORE_MADE },
      });
      await refill(world);
      expect(slotWrites(world.db)).toEqual(plan);
    },
  );
});

describe('by Pool place: an out Fighter is replaced from any Pool, Pool-mates kept apart', () => {
  const BY_PLACE = { seedingMode: 'by-pool-place' } as const;

  it('Pool A Anna (out), Ben, Chloé; Pool B Dan, Eve: Pool A sends Ben and Chloé', async () => {
    const world = seedingWorld({
      size: 4,
      pools: [
        ['anna', 'ben', 'chloe'],
        ['dan', 'eve'],
      ],
      out: { anna: 'withdrawn' },
    });
    await refill(world, BY_PLACE);
    // Base (top 2 asked): Anna 1 (slot 1 Anna v Ben), Chloé out of the bracket. Slice 10: Ben and Dan are the
    // two places 1, Eve and Chloé the places 2, kept out of a Pool-mate's bout (ruling 1392).
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'ben', 'eve'),
      seat('slot-2', 'dan', 'chloe'),
    ]);
  });

  it('Pool A of two, Anna (out) and Ben: nobody can replace her', async () => {
    const world = seedingWorld({
      size: 4,
      pools: [
        ['anna', 'ben'],
        ['dan', 'eve'],
      ],
      out: { anna: 'withdrawn' },
    });
    await refill(world, BY_PLACE);
    // Base (top 2 asked): Anna–Ben and Dan–Eve, Pool-mates in both bouts (ruling 1392).
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', 'eve'),
      seat('slot-2', 'dan', 'ben'),
    ]);
  });
});

describe('a bracket of 10 with a play-in round: its seats are its seed sides, R0 and R1', () => {
  // `singleElimBracket(10)`: R0P1 seed 7 v 10, R0P2 seed 8 v 9; R1 seed 1 v winner of R0P2,
  // 4 v 5, seed 2 v winner of R0P1, 3 v 6. Ten seats; a `winner of` side is none.
  /** Chloé (3rd) kept: the base's plan for ten. */
  const CHLOE_KEPT_10 = [
    seat('r0-slot-1', 'gus', 'jade'),
    seat('r0-slot-2', 'hana', 'ivan'),
    seat('slot-1', 'anna', null),
    seat('slot-2', 'dan', 'eve'),
    seat('slot-3', 'ben', null),
    seat('slot-4', 'chloe', 'fanny'),
  ];

  it('12 registered, Chloé (3rd) withdrawn: Karl (11th) takes seed 10, every seed below her up one', async () => {
    const world = seedingWorld({ size: 10, out: { chloe: 'withdrawn' } });
    await refill(world);
    // Base: CHLOE_KEPT_10, Karl out of the bracket.
    expect(slotWrites(world.db)).toEqual([
      seat('r0-slot-1', 'hana', 'karl'),
      seat('r0-slot-2', 'ivan', 'jade'),
      seat('slot-1', 'anna', null),
      seat('slot-2', 'eve', 'fanny'),
      seat('slot-3', 'ben', null),
      seat('slot-4', 'dan', 'gus'),
    ]);
  });

  it('10 registered, Chloé withdrawn: nobody can replace her, she keeps seed 3', async () => {
    const world = seedingWorld({
      size: 10,
      field: FIELD.slice(0, 10),
      out: { chloe: 'withdrawn' },
    });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(CHLOE_KEPT_10);
  });
});

describe('the automatic re-fill keeps a seated out Fighter (ruling 1351)', () => {
  it('Ben withdrawn after the fill, a Pool bout completed again: Ben keeps seed 2, the drift fresh', async () => {
    const out = { ben: 'withdrawn' } as const;
    const world = seedingWorld({ size: 8, stored: FIELD, out });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(BASE_8);

    // The bracket read over the slots the re-fill wrote: no banner.
    const after = seedingWorld({ size: 8, slots: slotsAfter(world.db, 8), out });
    const bracket = await after.service.getTournamentBracket(T);
    expect(bracket!.seedingDrift).toMatchObject({ state: 'fresh', changedSlotIds: [] });
  });

  it('Anna withdrawn before the fill (replaced, not seated): the re-fill still replaces her', async () => {
    const world = seedingWorld({ size: 8, stored: without('anna'), out: { anna: 'withdrawn' } });
    await refill(world);
    // Base: Anna back at seed 1, every seed moved down one.
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED);
  });

  it('nobody out: the base’s slot writes', async () => {
    const world = seedingWorld({ size: 8, stored: FIELD });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(BASE_8);
  });

  it('a reserve on Anna’s slot, Anna out by her no-show: she is not seated, so she is replaced', async () => {
    // Call 90's named edge: the slot names Mia, the reserve; the plan writes over her.
    const slots = r1Slots(8, FIELD);
    slots[0] = { ...slots[0], registration_a_id: 'mia' };
    const world = seedingWorld({ size: 8, slots, out: { anna: 'withdrawn' } });
    await refill(world);
    // Base: Anna written back over the reserve (BASE_8).
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED);
  });

  it('Anna replaced, then brought back: she takes seed 1 again and Ivan leaves', async () => {
    const world = seedingWorld({ size: 8, stored: without('anna') });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(BASE_8);
  });

  it('… but once a first-round bout runs, the re-fill refuses as at the base', async () => {
    const world = seedingWorld({ size: 8, stored: without('anna'), running: ['slot-2'] });
    await expect(refill(world)).resolves.toMatchObject({ skipped: 'r1_already_started' });
    expect(slotWrites(world.db)).toEqual([]);
  });
});

describe('the organiser’s button ranks every out Fighter as movable (rulings 1351, 1364)', () => {
  it('Ben out after the fill, a bracket of 8: Ben replaced, Ivan seated', async () => {
    const world = seedingWorld({ size: 8, stored: FIELD, out: { ben: 'withdrawn' } });
    await button(world);
    expect(slotWrites(world.db)).toEqual(BEN_REPLACED);
  });

  it('Ben out after the fill, 4 for a bracket of 4: nobody can replace him, he stays', async () => {
    const world = seedingWorld({ size: 4, field: FOUR, stored: FOUR, out: { ben: 'withdrawn' } });
    await button(world);
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });
});

describe('the reseed by Pool rank ranks every out Fighter as movable', () => {
  it('Chloé out: the populate’s plan, Ivan seated', async () => {
    const world = seedingWorld({ size: 8, stored: FIELD, out: { chloe: 'withdrawn' } });
    await reseed(world);
    expect(slotWrites(world.db)).toEqual(CHLOE_REPLACED);
  });

  it('4 for a bracket of 4, Anna out: the populate’s plan, Anna at seed 1', async () => {
    const world = seedingWorld({ size: 4, field: FOUR, stored: FOUR, out: { anna: 'withdrawn' } });
    await reseed(world);
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('Ben (seed 2) withdrawn after the fill: the reseed gives his seat to Ivan', async () => {
    const world = seedingWorld({ size: 8, stored: FIELD, out: { ben: 'withdrawn' } });
    await reseed(world);
    // Base: BASE_8, Ben kept.
    expect(slotWrites(world.db)).toEqual(BEN_REPLACED);
  });
});

describe('ruling 1354: a double-elimination bracket moves nobody', () => {
  it('Anna out before the fill: the re-fill and the reseed seed her at 1, as the base', async () => {
    const setup = { type: 'double_elim', size: 8, out: { anna: 'withdrawn' } } as const;
    const filled = seedingWorld(setup);
    await refill(filled);
    expect(slotWrites(filled.db)).toEqual(BASE_8);

    const reseeded = seedingWorld({ ...setup, stored: FIELD });
    await reseed(reseeded);
    expect(slotWrites(reseeded.db)).toEqual(BASE_8);
    // No out read: nothing could move.
    expect(selectsFor(reseeded.db.from, 'registrations')).toEqual([]);
  });
});

// S2 part 3, the review: a setting of the levels no bout mends is no gate to wait for in silence.
describe('the automatic re-fill, and levels that can never seed', () => {
  it('throws the refusal, so the fill after the last bout logs it and tells the organisers', async () => {
    const world = seedingWorld({ size: 8 });
    const click = new BadRequestException({ code: 'lower_seats_fill_bracket' });
    // The private resolver answers the refusal (`tiersSeatingRefusal`'s, tested on its own).
    const resolver = world.service as unknown as { resolveSeedingRankings: () => unknown };
    vi.spyOn(resolver, 'resolveSeedingRankings').mockResolvedValue({
      ok: false,
      reason: 'tiers_cannot_seed',
      refusal: click.message,
      click,
    });
    await expect(refill(world)).rejects.toBe(click);
  });
});

describe('the out read (Call 90)', () => {
  it('Pools not finished: the re-fill reads no Registration at all', async () => {
    const world = seedingWorld({ size: 8, poolsOpen: true, out: { chloe: 'withdrawn' } });
    await expect(refill(world)).resolves.toMatchObject({ skipped: 'pools_not_finished' });
    expect(queriedTables(world.db.from)).not.toContain('registrations');
  });

  it('nobody out: the base’s reads plus the one out read, and the base’s writes', async () => {
    const world = seedingWorld({ size: 8 });
    await refill(world);

    // Each slot: its write, its bout read, its bout's write.
    const eachSlot = ['bracket_slots', 'matches', 'matches'];
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the bracket
      'bracket_slots', // its first-round slots
      'matches', // a first-round bout started?
      'phases', // the Pool phase
      'registrations', // NEW: who is out, how "nobody" is known
      'phases', // the config, written first
      ...eachSlot,
      ...eachSlot,
      ...eachSlot,
      ...eachSlot,
      'audit_log',
    ]);
    expect(selectsFor(world.db.from, 'registrations')).toEqual(['id, out_since']);
    expect(filtersFor(world.db.from, 'registrations', 'eq')).toEqual([['tournament_id', T]]);
    expect(filtersFor(world.db.from, 'registrations', 'in')).toEqual([
      ['status', ['withdrawn', 'disqualified']],
    ]);
    expect(filtersFor(world.db.from, 'registrations', 'order')).toEqual([
      ['id', { ascending: true }],
    ]);
    expect(writesTo(world.db, 'bracket_slots').map((w) => w.row)).toEqual(
      BASE_8.map(([, row]) => row),
    );
  });

  it('never on a double-elimination bracket', async () => {
    const world = seedingWorld({ type: 'double_elim', size: 8, out: { anna: 'withdrawn' } });
    await refill(world);
    expect(selectsFor(world.db.from, 'registrations')).toEqual([]);
  });
});
