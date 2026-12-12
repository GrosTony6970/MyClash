/**
 * The first-round places a fill leaves holding nobody (slice 10 Calls 10, 12, 13; rulings 1387,
 * 1395, 1397). A fill by overall rank or by Pool place seats the entrants the Pools rank, so an
 * entrant in no Pool is never seated, and a bracket with more places than ranked entrants keeps its
 * last places empty. The fill counts them in its answer (`places-empty`) and its audit line
 * (`emptySeats`); the bracket read counts them over its slots once a fill has run. No notice is
 * sent (1395). The rating, draw and seed fills seat every entrant still in, Pool or not (1397).
 * Twelve registered, a bracket of 12: Lena in no Pool, the other eleven in one. Each case says what
 * the base answered.
 */
import { describe, expect, it } from 'vitest';
import { singleElimBracket } from '@myclash/rules/scheduling';
import { queriedTables, writesTo } from '../../common/testing/supabase-chain';
import { FOUR, seedingWorld, T, without } from './phases.seeding-out.fixtures';
import { slotsAfter, slotWrites } from './phases.seeding-writes.fixtures';

type Setup = Parameters<typeof seedingWorld>[0];
type World = ReturnType<typeof seedingWorld>;
type Dto = Parameters<World['service']['populateBracket']>[1];

const ELEVEN = without('lena');
/** Twelve registered, a bracket of 12; Lena registered, in no Pool. */
const lenaInNoPool = (setup: Partial<Setup> = {}) =>
  seedingWorld({ size: 12, field: ELEVEN, others: { lena: 'registered' }, ...setup });

/** The organiser's "Auto-populate bracket". */
const button = ({ service }: World, dto: Dto = {}) =>
  service.populateBracket(T, dto, 'user-1', { seats: 'drop-out' });

const auditPayload = ({ db }: World) => {
  const audit = writesTo(db, 'audit_log');
  expect(audit).toHaveLength(1);
  return (audit[0]!.row as { payload_json: Record<string, unknown> }).payload_json;
};

/** Every entrant a slot write seats. */
const seatedIn = ({ db }: World) =>
  slotWrites(db).flatMap(([, row]) => {
    const sides = row as { registration_a_id: string | null; registration_b_id: string | null };
    return [sides.registration_a_id, sides.registration_b_id].filter(Boolean);
  });

/** The bracket read over the slots a fill wrote (`slotsAfter`), with this stored config. */
const readAfter = async (filled: World, setup: Omit<Setup, 'slots'>) => {
  const world = seedingWorld({ ...setup, slots: slotsAfter(filled.db, setup.size) });
  return { world, bracket: (await world.service.getTournamentBracket(T))! };
};
const OVERALL = { populateSeedingMode: 'overall' };

const ONE_EMPTY = [{ code: 'places-empty', count: 1 }];

const SIX = FOUR.concat('eve', 'fanny');
/** A bracket of 8 for six as made before play-ins: seeds 1 and 2 face a bye (no seed). */
const BYES_8 = singleElimBracket(6, { bracketSize: 8 })
  .slots.filter((slot) => slot.round === 1)
  .map((slot) => ({
    id: `slot-${slot.position}`,
    phase_id: 'bracket-1',
    round: 1,
    position: slot.position,
    source_a_type: slot.sourceAType,
    source_a_ref: slot.homeSource,
    source_b_type: slot.sourceBType,
    source_b_ref: slot.awaySource,
    registration_a_id: null,
    registration_b_id: null,
    team_a_id: null,
    team_b_id: null,
  }));

/** The base's calls of the fill, table by table (each of the 8 slots: write, bout read, write). */
const FILL_CALLS = [
  'phases',
  'bracket_slots',
  'matches',
  'phases',
  'registrations',
  'phases',
  ...Array.from({ length: 8 }, () => ['bracket_slots', 'matches', 'matches']).flat(),
  'audit_log',
];
/** The base's reads of the bracket read. */
const READ_CALLS = [
  'phases',
  'bracket_slots',
  'matches',
  'matches',
  'registrations',
  'registrations',
  'tournaments',
  'lices',
  'referee_assignments',
  'phases',
  'registrations',
];

describe('a fill counts the places it leaves empty (Call 12)', () => {
  it('overall rank, Lena in no Pool: one place empty, Lena in no write', async () => {
    const world = lenaInNoPool();
    const answer = await button(world);
    // Base: warnings [], and no emptySeats in the audit line.
    expect(answer.warnings).toEqual(ONE_EMPTY);
    expect(seatedIn(world)).toHaveLength(11);
    expect(JSON.stringify(world.db.writes)).not.toContain('lena');
    expect(auditPayload(world)).toMatchObject({ seedingMode: 'overall', emptySeats: 1 });
  });

  it('by Pool place, the Pools holding eleven: one place empty too', async () => {
    const world = lenaInNoPool();
    const answer = await button(world, { seedingMode: 'by-pool-place' });
    expect(answer.warnings).toEqual(ONE_EMPTY);
    expect(JSON.stringify(world.db.writes)).not.toContain('lena');
    expect(auditPayload(world)).toMatchObject({ seedingMode: 'by-pool-place', emptySeats: 1 });
  });

  it('a full fill: no warning, and none empty in the audit line', async () => {
    const world = seedingWorld({ size: 8 });
    const answer = await button(world);
    expect(answer.warnings).toEqual([]);
    expect(auditPayload(world)).toMatchObject({ emptySeats: 0 });
  });

  it('double elimination by rating, Dan withdrawn: his seed stays empty (1354)', async () => {
    const world = seedingWorld({
      type: 'double_elim',
      strategy: 'by-rating',
      noPools: true,
      size: 4,
      field: FOUR,
      stored: FOUR,
      out: { dan: 'withdrawn' },
    });
    const answer = await button(world);
    expect(answer.warnings).toEqual(ONE_EMPTY);
    expect(auditPayload(world)).toMatchObject({ emptySeats: 1 });
  });

  it('a bracket of 8 made for six with byes (before play-ins): a bye is no empty place', async () => {
    const world = seedingWorld({ size: 8, field: SIX, slots: BYES_8 });
    const answer = await button(world);
    expect(answer.warnings).toEqual([]);
    expect(seatedIn(world)).toHaveLength(6);
    expect(auditPayload(world)).toMatchObject({ emptySeats: 0 });
  });
});

describe('the rating, draw and seed fills seat every entrant still in (1397)', () => {
  it.each([
    ['by rating', { strategy: 'by-rating' }],
    ['by draw', { strategy: 'random', randomSeed: 7 }],
    ['by Registration seed, no Pool phase', { noPools: true }],
  ] as const)('%s: Lena is seated, no place empty', async (_, setup) => {
    const world = lenaInNoPool(setup);
    const answer = await button(world);
    // As the base: these fills rank the Registrations, not the Pools.
    expect(seatedIn(world)).toContain('lena');
    expect(seatedIn(world)).toHaveLength(12);
    expect(answer.warnings).toEqual([]);
  });
});

describe('the bracket read counts the empty places once a fill has run (Call 12)', () => {
  it('after the overall fill with Lena in no Pool: one', async () => {
    const filled = lenaInNoPool();
    await button(filled);
    const { bracket } = await readAfter(filled, { size: 12, field: ELEVEN, config: OVERALL });
    // Base: no emptySeats.
    expect(bracket.emptySeats).toBe(1);
  });

  it('the same slots with no stored mode: nothing counted before a fill', async () => {
    const filled = lenaInNoPool();
    await button(filled);
    const { bracket } = await readAfter(filled, { size: 12, field: ELEVEN });
    expect(bracket.emptySeats).toBe(0);
  });

  it('a stored null: never filled, no mode and nothing counted', async () => {
    const filled = lenaInNoPool();
    await button(filled);
    const config = { populateSeedingMode: null };
    const { bracket } = await readAfter(filled, { size: 12, field: ELEVEN, config });
    // Base: the mode read as `overall` (a fill had run), the count gated apart on truthiness.
    expect(bracket).toMatchObject({ populateSeedingMode: null, emptySeats: 0 });
  });

  it('after a full fill: none', async () => {
    const filled = seedingWorld({ size: 8 });
    await button(filled);
    const { bracket } = await readAfter(filled, { size: 8, config: OVERALL });
    expect(bracket.emptySeats).toBe(0);
  });
});

describe('no notice, and no read added (1395)', () => {
  it('the fill: the tables and the functions the base called, in its order', async () => {
    const world = lenaInNoPool();
    await button(world);
    expect(queriedTables(world.db.from)).toEqual(FILL_CALLS);
    expect(world.db.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: T }],
      ['stamp_match_rules', { p_tournament_id: T }],
    ]);
  });

  it('the read: the tables the base read, in its order, and no function', async () => {
    const filled = lenaInNoPool();
    await button(filled);
    const { world } = await readAfter(filled, { size: 12, field: ELEVEN, config: OVERALL });
    expect(queriedTables(world.db.from)).toEqual(READ_CALLS);
    expect(world.db.rpc.mock.calls).toEqual([]);
  });
});
