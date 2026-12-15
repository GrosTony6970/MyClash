/**
 * The fill by Pool place (slice 10 Calls 8-11; rulings 1387, 1388, 1392, 1394). The cross-Pool
 * order runs over every place of every Pool; an out entrant gives her seat to whoever is still in,
 * from any Pool; the order is then made again without her, so her Pool's places close up; and the
 * seeds are placed so that Pool-mates meet in round 1 only when they must. Each case says what the
 * base answered. Each 1394 world also says what "next in order" would answer: the first order
 * closed up without her, the reading 1394 refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { selectsFor } from '../../common/testing/supabase-chain';
import { BEFORE_MADE, FIELD, seedingWorld, T } from './phases.seeding-out.fixtures';
import { seat, slotsAfter, slotWrites, teamSeat } from './phases.seeding-writes.fixtures';

type Setup = Parameters<typeof seedingWorld>[0];
type World = ReturnType<typeof seedingWorld>;
type Fill = (world: World) => Promise<unknown>;

/** The automatic re-fill, as `maybePopulateBracket` sends it after a Pool bout. */
const refill: Fill = ({ service }) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
/** The organiser's "Auto-populate bracket", the page's stored choice unchanged. */
const button: Fill = ({ service }) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
/** The button with "By Pool place" picked on the page. */
const buttonByPlace: Fill = ({ service }) =>
  service.populateBracket(T, { seedingMode: 'by-pool-place' }, 'user-1', { seats: 'drop-out' });

/** The stored fill choice: by Pool place. */
const BY_PLACE = { populateSeedingMode: 'by-pool-place' };

/** Pools of `size`, cut from the field in order (Anna … first). */
const poolsOf = (count: number, size: number) =>
  Array.from({ length: count }, (_, k) => FIELD.slice(k * size, (k + 1) * size));
const ANNA_OUT = { anna: 'withdrawn' } as const;

/** Three Pools of four in a bracket of 8: E5, the order as it is (three Pools keep Pool-mates apart). */
const E5 = [
  seat('slot-1', 'anna', 'gus'),
  seat('slot-2', 'jade', 'fanny'),
  seat('slot-3', 'eve', 'chloe'),
  seat('slot-4', 'ivan', 'ben'),
];
/** W2's answer: Ben replaces Anna at Pool 1's first place, Ivan seated. */
const W2 = [
  seat('slot-1', 'ben', 'fanny'),
  seat('slot-2', 'hana', 'eve'),
  seat('slot-3', 'dan', 'ivan'),
  seat('slot-4', 'gus', 'chloe'),
];
/** W2's world with Anna kept at seed 1 (the order of nine cut at eight: Ivan out). */
const ANNA_KEPT = [
  seat('slot-1', 'anna', 'fanny'),
  seat('slot-2', 'hana', 'eve'),
  seat('slot-3', 'dan', 'chloe'),
  seat('slot-4', 'gus', 'ben'),
];
/** E7: four Pools of three in eight seats, no first-round bout of Pool-mates. */
const E7 = [
  seat('slot-1', 'anna', 'eve'),
  seat('slot-2', 'jade', 'hana'),
  seat('slot-3', 'dan', 'ben'),
  seat('slot-4', 'gus', 'karl'),
];

const STORY = {
  /** Three Pools of four, a bracket of 8. */
  nextInLine: { size: 8, pools: poolsOf(3, 4) },
  /** Pools Anna … Fanny and Gus … Lena, a bracket of 10 (a play-in), Anna withdrawn. */
  w1: { size: 10, pools: poolsOf(2, 6), out: ANNA_OUT, config: BY_PLACE },
  /** Three Pools of three, a bracket of 8, Anna withdrawn. */
  w2: { size: 8, pools: poolsOf(3, 3), out: ANNA_OUT, config: BY_PLACE },
  /** Three Pools of four, a bracket of 8, Anna withdrawn. */
  w3: { size: 8, pools: poolsOf(3, 4), out: ANNA_OUT, config: BY_PLACE },
  /** Four Pools of three, a bracket of 8. */
  e7: { size: 8, pools: poolsOf(4, 3), config: BY_PLACE },
} satisfies Record<string, Setup>;
/** W2's world after a fill that kept Anna (she went out after it): she holds seed 1. */
const W6: Setup = {
  ...STORY.w2,
  stored: ['anna', 'dan', 'gus', 'hana', 'eve', 'ben', 'chloe', 'fanny'],
};

describe('the next in line takes an empty place (ruling 1387)', () => {
  it('three Pools of four, a bracket of 8: every place counts, seeds 7 and 8 filled', async () => {
    const world = seedingWorld(STORY.nextInLine);
    await buttonByPlace(world);
    // Base (top 2 asked): the top 2 of each Pool, six seated, seeds 7 and 8 empty (Anna and Eve
    // face nobody).
    expect(slotWrites(world.db)).toEqual(E5);
  });

  it('a team Tournament: the same, in the team columns', async () => {
    const world = seedingWorld({ ...STORY.nextInLine, kind: 'team' });
    await buttonByPlace(world);
    // Base (top 2 asked): the top 2 of each Pool, team Anna and team Eve facing an empty seed.
    expect(slotWrites(world.db)).toEqual([
      teamSeat('slot-1', 'anna', 'gus'),
      teamSeat('slot-2', 'jade', 'fanny'),
      teamSeat('slot-3', 'eve', 'chloe'),
      teamSeat('slot-4', 'ivan', 'ben'),
    ]);
  });
});

describe('a place with too few seats gives them to its best overall (decision 49)', () => {
  it('three Pools of four, a bracket of 8: Karl and Chloé, the best thirds, Gus cut', async () => {
    // The thirds rank Karl (7th), Chloé (8th), Gus (9th) overall. By Pool order, Chloé and Gus.
    const field = [
      ...['anna', 'eve', 'ivan', 'ben', 'fanny', 'jade'],
      ...['karl', 'chloe', 'gus', 'dan', 'hana', 'lena'],
    ];
    const world = seedingWorld({ ...STORY.nextInLine, field });
    await buttonByPlace(world);
    const seated = slotWrites(world.db).flatMap(([, row]) => {
      const sides = row as { registration_a_id: string | null; registration_b_id: string | null };
      return [sides.registration_a_id, sides.registration_b_id];
    });
    expect(seated).toContain('karl');
    expect(seated).toContain('chloe');
    expect(seated).not.toContain('gus');
    expect(world.poolStandings.getPoolStandings).toHaveBeenCalledWith(T, 'overall', 'shown');
  });
});

describe('a replaced out entrant: the order is made again without her (ruling 1394)', () => {
  it('W1, a play-in: Ben takes Pool 1’s first place, Fanny seated, Lena cut', async () => {
    const world = seedingWorld(STORY.w1);
    await refill(world);
    // Base: Anna kept at seed 1 (her Pool holds five still in, below the default N 6); Fanny and
    // Lena cut. "Next in order" would seat Lena (R0P1 Jade–Lena) and cut Fanny.
    expect(slotWrites(world.db)).toEqual([
      seat('r0-slot-1', 'jade', 'fanny'),
      seat('r0-slot-2', 'eve', 'karl'),
      seat('slot-1', 'ben', null),
      seat('slot-2', 'hana', 'dan'),
      seat('slot-3', 'gus', null),
      seat('slot-4', 'chloe', 'ivan'),
    ]);
  });

  it('W3, three Pools of four: Dan seated (Pool 1 keeps three), Karl cut', async () => {
    const world = seedingWorld(STORY.w3);
    await refill(world);
    // Base (the default N 2): six seated, slot-1 Ben v nobody, slot-3 Eve v nobody. "Next in
    // order" would seat Karl and cut Dan: Pool 1 would send two, Pool 3 four.
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'ben', 'gus'),
      seat('slot-2', 'jade', 'fanny'),
      seat('slot-3', 'eve', 'dan'),
      seat('slot-4', 'ivan', 'chloe'),
    ]);
  });

  it('W3 in a team Tournament: the same, in the team columns', async () => {
    const world = seedingWorld({ ...STORY.w3, kind: 'team' });
    await refill(world);
    expect(slotWrites(world.db)).toEqual([
      teamSeat('slot-1', 'ben', 'gus'),
      teamSeat('slot-2', 'jade', 'fanny'),
      teamSeat('slot-3', 'eve', 'dan'),
      teamSeat('slot-4', 'ivan', 'chloe'),
    ]);
  });
});

describe('an out entrant gives her place to anyone still in, from any Pool (ruling 1388)', () => {
  it('W2, three Pools of three: Anna replaced, Ivan (Pool 3) seated', async () => {
    const world = seedingWorld(STORY.w2);
    await refill(world);
    // Base (N 3 stored): Anna kept (her Pool held no fourth), Ivan cut: ANNA_KEPT.
    expect(slotWrites(world.db)).toEqual(W2);
  });

  it('W4: Anna out before the bracket was made gives her place first, so Dan (out since) is kept', async () => {
    const world = seedingWorld({
      size: 4,
      pools: [
        ['anna', 'ben'],
        ['dan', 'eve', 'fanny'],
      ],
      out: { anna: 'withdrawn', dan: 'withdrawn' },
      outSince: { anna: BEFORE_MADE },
      config: BY_PLACE,
    });
    await refill(world);
    // Base (N 2 stored): Anna kept in Pool 1 (nobody behind Ben), Dan replaced in Pool 2 by Fanny. One Pool 2
    // pair cannot be avoided (Pool 2 holds three of four seats): Dan and Eve sit in opposite halves.
    expect(slotWrites(world.db)).toEqual([
      seat('slot-1', 'dan', 'fanny'),
      seat('slot-2', 'ben', 'eve'),
    ]);
  });
});

describe('W6: the re-fill keeps a seated out entrant, the button replaces her (rulings 1351, 1364)', () => {
  it('the automatic re-fill: Anna keeps seed 1, nothing moves', async () => {
    const world = seedingWorld(W6);
    await expect(refill(world)).resolves.toMatchObject({ moved: false });
    expect(slotWrites(world.db)).toEqual(ANNA_KEPT);
  });

  it('the organiser’s button on the same bracket: W2’s seats', async () => {
    const world = seedingWorld(W6);
    await button(world);
    // Base (N 3 stored): Anna kept by the button too (her Pool held no fourth): ANNA_KEPT.
    expect(slotWrites(world.db)).toEqual(W2);
  });
});

describe('Pool-mates apart in round 1 (ruling 1392)', () => {
  it('four Pools of three, a bracket of 8: E7', async () => {
    const world = seedingWorld(STORY.e7);
    await refill(world);
    // Base (N 1 stored): the top 1 of each Pool, four seated, seeds 5 to 8 empty.
    expect(slotWrites(world.db)).toEqual(E7);
  });
});

describe('a double-elimination bracket moves nobody (ruling 1354)', () => {
  it('W2’s world: Anna kept, the placement on round 1 of the winners’ side, no out read', async () => {
    const world = seedingWorld({ ...STORY.w2, type: 'double_elim' });
    await refill(world);
    // As the base: three Pools already keep Pool-mates apart.
    expect(slotWrites(world.db)).toEqual(ANNA_KEPT);
    expect(selectsFor(world.db.from, 'registrations')).toEqual([]);
  });
});

describe('the drift check reproduces the fill (Call 11)', () => {
  // The fixture's bouts hold their rules copy, so the bracket read's list warns nothing.
  let warnings: () => string[] = () => [];
  beforeEach(() => {
    warnings = warningsOf('ListBoard');
  });
  afterEach(() => vi.restoreAllMocks());
  it.each([
    ['the next in line', STORY.nextInLine, buttonByPlace, BY_PLACE],
    ['W1', STORY.w1, refill, STORY.w1.config],
    ['W2', STORY.w2, refill, STORY.w2.config],
    ['W3', STORY.w3, refill, STORY.w3.config],
    ['W6 after the button', W6, button, STORY.w2.config],
    ['E7', STORY.e7, refill, STORY.e7.config],
  ] as const)('%s: the bracket read over the written slots says fresh', async (...story) => {
    const [, setup, fill, config] = story;
    const filled = seedingWorld(setup);
    await fill(filled);
    const after = seedingWorld({ ...setup, config, slots: slotsAfter(filled.db, setup.size) });
    const bracket = await after.service.getTournamentBracket(T);
    expect(bracket!.seedingDrift).toMatchObject({ state: 'fresh', changedSlotIds: [] });
    expect(warnings()).toEqual([]);
  });
});
