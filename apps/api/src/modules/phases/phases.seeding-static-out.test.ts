/**
 * A bracket seeded by rating, by draw or by stored seed while a Fighter is out (slice 8, D6;
 * rulings 1351, 1354, 1364; Call 90). Before 1364 the read left an out Fighter out, so a bracket
 * of 4 generated for four kept an empty seed and a one-sided bout that waited. Now she is ranked:
 * seated when nobody still in can take her seat, replaced when someone can; one out before the
 * bracket was made gives her seat before one out since (ruling 1365). Each case where the base
 * answered otherwise says what it answered.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { generateBracketDouble } from '../../common/testing/generate-bracket-double';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';
import { EMPTY_SLOT_SIDES } from './seat-columns';
import { BEFORE_MADE, FIELD, FOUR, seedingWorld, T } from './phases.seeding-out.fixtures';
import { BASE_4, seat, slotsAfter, slotWrites } from './phases.seeding-writes.fixtures';

type World = ReturnType<typeof seedingWorld>;

const FIVE = FIELD.slice(0, 5);
/** A bracket of 4 for Anna … Eve, Anna replaced: Ben, Chloé, Dan, Eve. */
const ANNA_REPLACED_4 = [seat('slot-1', 'ben', 'eve'), seat('slot-2', 'chloe', 'dan')];
/** A bracket of 4 for Anna … Eve, Dan replaced: Eve takes seed 4. */
const DAN_REPLACED_4 = [seat('slot-1', 'anna', 'eve'), seat('slot-2', 'ben', 'chloe')];
/** The base's answer for four with Dan out: seed 4 empty, Anna's bout waits with one side. */
const SEED_4_EMPTY = [seat('slot-1', 'anna', null), seat('slot-2', 'ben', 'chloe')];

const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
const reseed = ({ service }: World, strategy: 'by-rating' | 'snake') =>
  service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy });

/**
 * The first-round slots Generate Bracket writes for `qualifyCount` (its sizing, not the count of
 * the Registrations: the story seeds none, so a count would throw), keyed as `r1Slots` keys them.
 */
async function generatedSlots(qualifyCount: number): Promise<SupabaseRow[]> {
  const tournament = {
    id: T,
    weapon: 'longsword',
    event_id: 'event-1',
    entrant_kind: 'individual',
    events: { organization_id: 'org-1' },
    ruleset_code: 'TF_v1',
    ruleset_version: '1.1.0',
  };
  const generated = generateBracketDouble();
  const [tables, stamp] = withStampedRules({
    tournaments: { rows: [tournament] },
    // Five registered at Generate: a qualify count above them is refused (ruling 1373).
    registrations: {
      rows: FIVE.map((id) => ({ id, tournament_id: T, status: 'registered' })),
    },
    phases: { rows: [] },
  });
  const db = mockSupabase(tables, { ...stamp, ...generated.answers });
  const service = new PhasesService(
    db as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
  );
  await service.generateBracket(T, { qualifyCount, seedingStrategy: 'by-rating' }, false, 'user-1');
  return generated.calls[0]!.p_slots.filter((slot) => slot.round <= 1).map((slot) => ({
    phase_id: 'bracket-1',
    round: slot.round,
    position: slot.position,
    source_a_type: slot.sourceAType,
    source_a_ref: slot.sourceARef,
    source_b_type: slot.sourceBType,
    source_b_ref: slot.sourceBRef,
    ...EMPTY_SLOT_SIDES,
    id: `${slot.round === 0 ? 'r0-' : ''}slot-${slot.position}`,
  }));
}

/** Straight to the bracket, no Pool phase: by rating or by stored seed. */
const straight = (strategy: 'by-rating' | 'snake', field: readonly string[], out?: string) =>
  seedingWorld({ strategy, noPools: true, size: 4, field, out: out ? { [out]: 'withdrawn' } : {} });

describe('nobody can replace her: she is seated (ruling 1364)', () => {
  it('by rating, a bracket of 4 for Anna … Dan, Dan withdrawn before the fill: Dan at seed 4', async () => {
    const world = straight('by-rating', FOUR, 'dan');
    await button(world);
    // Base: SEED_4_EMPTY. Now R1P1 Anna v Dan, two-sided; Marc forfeits it by hand (1340).
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('by stored seed: the same', async () => {
    const world = straight('snake', FOUR, 'dan');
    await button(world);
    // Base: SEED_4_EMPTY.
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });
});

describe('someone can replace her: she gives her seat (ruling 1364)', () => {
  it('by rating, a bracket of 4 for Anna … Eve, Anna withdrawn: Ben, Chloé, Dan, Eve', async () => {
    const world = straight('by-rating', FIVE, 'anna');
    await button(world);
    // As the base (its read left Anna out).
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED_4);
  });

  it('by stored seed: the same', async () => {
    const world = straight('snake', FIVE, 'anna');
    await button(world);
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED_4);
  });

  it('a bracket Generate Bracket made for qualifyCount 4, five registered: the same', async () => {
    const slots = await generatedSlots(4);
    const world = seedingWorld({
      strategy: 'by-rating',
      noPools: true,
      size: 4,
      field: FIVE,
      out: { anna: 'withdrawn' },
      slots,
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED_4);
  });
});

describe('the reseed ranks as the populate', () => {
  it('by rating, four, Dan out: Dan at seed 4', async () => {
    const world = straight('by-rating', FOUR, 'dan');
    await reseed(world, 'by-rating');
    // Base: SEED_4_EMPTY.
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('by rating, five, Anna out: Ben, Chloé, Dan, Eve', async () => {
    const world = straight('by-rating', FIVE, 'anna');
    await reseed(world, 'by-rating');
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED_4);
  });
});

describe.each([
  ['by rating', { strategy: 'by-rating' }],
  ['by stored seed', { strategy: 'snake', noPools: true }],
] as const)('Dan withdrawn after the fill, the bracket filled again (%s)', (_, how) => {
  const afterFill = (field: readonly string[]) =>
    seedingWorld({ ...how, size: 4, field, stored: FOUR, out: { dan: 'withdrawn' } });

  it('the automatic re-fill keeps Dan at seed 4, four for a bracket of 4 (1351)', async () => {
    const world = afterFill(FOUR);
    await refill(world);
    // Base: SEED_4_EMPTY.
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('the automatic re-fill keeps Dan at seed 4, five for a bracket of 4 (1351)', async () => {
    const world = afterFill(FIVE);
    await refill(world);
    // Base: DAN_REPLACED_4 (its read left Dan out).
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('the button keeps him when nobody can replace him', async () => {
    const world = afterFill(FOUR);
    await button(world);
    // Base: SEED_4_EMPTY.
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('the button gives his seat to Eve when she can take it', async () => {
    const world = afterFill(FIVE);
    await button(world);
    expect(slotWrites(world.db)).toEqual(DAN_REPLACED_4);
  });
});

describe('a draw runs over the whole list, in and out', () => {
  it('Dan seated and out, the re-fill with nothing else changed: the same draw', async () => {
    const draw = { strategy: 'random', randomSeed: 7, size: 4, field: FOUR } as const;
    const first = seedingWorld(draw);
    await refill(first);

    const again = seedingWorld({
      ...draw,
      slots: slotsAfter(first.db, 4),
      out: { dan: 'withdrawn' },
    });
    await refill(again);
    // Base: a draw over three, so another plan and one seed empty.
    expect(slotWrites(again.db)).toEqual(slotWrites(first.db));
  });

  it('five for four, Anna withdrawn: the draw runs over five, then Anna gives her seat', async () => {
    const world = seedingWorld({
      strategy: 'random',
      randomSeed: 7,
      size: 4,
      field: FIVE,
      out: { anna: 'withdrawn' },
    });
    await button(world);
    // Seed 7 over five: Dan, Ben, Chloé, Eve, Anna; Anna replaced. Base, a draw over four:
    // Dan, Chloé, Eve, Ben, so R1P1 Dan v Ben and R1P2 Chloé v Eve.
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'dan', 'eve'),
      seat('slot-2', 'ben', 'chloe'),
    ]);
  });
});

describe('ruling 1365: an entrant out before the bracket was made gives the seat first', () => {
  // Xena, rated best and seed 1, withdrew before the bracket of 4 was made for Anna … Dan. Dan
  // withdrew after the fill. Nobody still in can take Dan's seat.
  const xenaAndDan = (strategy: 'by-rating' | 'snake') =>
    seedingWorld({
      strategy,
      noPools: true,
      size: 4,
      field: ['xena', ...FOUR],
      stored: FOUR,
      out: { xena: 'withdrawn', dan: 'withdrawn' },
      outSince: { xena: BEFORE_MADE },
    });
  it.each([
    ['by rating', 'by-rating'],
    ['by stored seed', 'snake'],
  ] as const)('%s, the button: R1P1 Anna v Dan, Xena not seated', async (_, strategy) => {
    const world = xenaAndDan(strategy);
    await button(world);
    // By rank alone (D6): Xena seed 1 and Dan dropped, R1P1 Xena v Chloé, R1P2 Anna v Ben.
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('the reseed by rating: the same', async () => {
    const world = xenaAndDan('by-rating');
    await reseed(world, 'by-rating');
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });

  it('one out only, out before the bracket was made: the answer of one out since', async () => {
    const world = seedingWorld({
      strategy: 'by-rating',
      noPools: true,
      size: 4,
      field: FIVE,
      out: { anna: 'withdrawn' },
      outSince: { anna: BEFORE_MADE },
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual(ANNA_REPLACED_4);
  });

  // Ruling 1370 (1364/1365 as built): Wanda withdrew a month ago and never fought; a bracket of 8 by
  // rating (`qualifyCount` 8) for six still in. Nobody can take seed 7: she does, so no place is
  // empty, and Ben wins R1P3 by a hand forfeit (1340). The base left seed 7 empty, its bout waiting.
  it('Wanda, out before the bracket, rated 7th, six in for 8 seats: seed 7, behind the six', async () => {
    const world = seedingWorld({
      strategy: 'by-rating',
      noPools: true,
      size: 8,
      field: [...FIELD.slice(0, 6), 'wanda'],
      out: { wanda: 'withdrawn' },
      outSince: { wanda: BEFORE_MADE },
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', null),
      seat('slot-2', 'dan', 'eve'),
      seat('slot-3', 'ben', 'wanda'),
      seat('slot-4', 'chloe', 'fanny'),
    ]);
  });
});

describe('what does not change', () => {
  it('a Swiss-seeded bracket, Dan withdrawn: the Swiss standings’ ranking, as the base', async () => {
    const world = seedingWorld({
      strategy: 'by-swiss-rank',
      noPools: true,
      size: 4,
      field: FOUR,
      out: { dan: 'withdrawn' },
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', 'dan'),
      seat('slot-2', 'ben', 'chloe'),
    ]);
  });

  // Closing review 8-3 M3: the Swiss standings move nobody, so the bracket time is not asked.
  it('a Swiss-seeded bracket whose time is no time, Dan withdrawn: the Swiss ranking, no fault', async () => {
    const world = seedingWorld({
      strategy: 'by-swiss-rank',
      noPools: true,
      size: 4,
      field: FOUR,
      out: { dan: 'withdrawn' },
      madeAt: '',
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'anna', 'dan'),
      seat('slot-2', 'ben', 'chloe'),
    ]);
  });

  it('a double-elimination bracket by rating, Dan withdrawn: the base’s ranking (1354)', async () => {
    const world = seedingWorld({
      type: 'double_elim',
      strategy: 'by-rating',
      noPools: true,
      size: 4,
      field: FOUR,
      out: { dan: 'withdrawn' },
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual(SEED_4_EMPTY);
  });

  it('a waitlist entry is neither ranked nor seated, rated best as she is', async () => {
    const world = seedingWorld({
      strategy: 'by-rating',
      noPools: true,
      size: 4,
      field: FOUR,
      others: { mia: 'waitlist' },
    });
    await button(world);
    expect(slotWrites(world.db)).toEqual(BASE_4);
  });
});

describe('nobody out: the base', () => {
  const ALL_STATUSES = ['registered', 'checked_in', 'done', 'withdrawn', 'disqualified'];

  it('by rating: the base’s writes; the read takes every status but the waitlist', async () => {
    const world = straight('by-rating', FOUR);
    await button(world);

    expect(slotWrites(world.db)).toEqual(BASE_4);
    // The seeding read, then the ratings' own read, paged to its empty page (every status:
    // `readRatedRegistrations`).
    const RATED = 'id, persons(hema_ratings_id, global_persons(hema_ratings_id))';
    expect(selectsFor(world.db.from, 'registrations')).toEqual([
      'id, seed, bib_number, status, out_since, persons(hema_ratings_id, global_persons(hema_ratings_id))',
      RATED,
      RATED,
    ]);
    expect(filtersFor(world.db.from, 'registrations', 'in')).toEqual([['status', ALL_STATUSES]]);
    expect(filtersFor(world.db.from, 'registrations', 'eq')).toEqual(
      Array(3).fill(['tournament_id', T]),
    );
  });

  it('by stored seed: the narrow select', async () => {
    const world = straight('snake', FOUR);
    await button(world);

    expect(slotWrites(world.db)).toEqual(BASE_4);
    expect(selectsFor(world.db.from, 'registrations')).toEqual([
      'id, seed, bib_number, status, out_since',
    ]);
    expect(filtersFor(world.db.from, 'registrations', 'eq')).toEqual([['tournament_id', T]]);
    expect(filtersFor(world.db.from, 'registrations', 'in')).toEqual([['status', ALL_STATUSES]]);
    expect(filtersFor(world.db.from, 'registrations', 'order')).toEqual([
      ['seed', { ascending: true, nullsFirst: false }],
    ]);
  });
});
