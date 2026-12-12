/**
 * The bracket's stored "top N of each Pool" (slice 9, Bug 1; Calls 1, 2; ruling 1379). The
 * automatic re-fill after a Pool bout sends no choice (`match-completion.service.ts`
 * `maybePopulateBracket`: `populateBracket(T, {}, 'system', …)`): it fills with the stored mode AND
 * the stored N. A fill by overall rank forgets the N; a fill that names an N stores it. Three Pools
 * of four, a bracket of 8: Pool 1 Anna, Ben, Chloé, Dan; Pool 2 Eve, Fanny, Gus, Hana; Pool 3
 * Ivan, Jade, Karl, Lena. Each case where the base answered otherwise says what it answered.
 */
import { describe, expect, it } from 'vitest';
import { queriedTables, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import {
  seat,
  seedingWorld,
  slotsAfter,
  slotWrites,
  T,
  teamSeat,
} from './phases.seeding-out.fixtures';

const POOLS = [
  ['anna', 'ben', 'chloe', 'dan'],
  ['eve', 'fanny', 'gus', 'hana'],
  ['ivan', 'jade', 'karl', 'lena'],
] as const;
const TOP_3 = { populateSeedingMode: 'top-n-per-pool', populateTopNPerPool: 3 } as const;

type Setup = Parameters<typeof seedingWorld>[0];
type World = ReturnType<typeof seedingWorld>;

const world = (setup: Partial<Setup> = {}) => seedingWorld({ size: 8, pools: POOLS, ...setup });

/** The automatic re-fill, exactly as `maybePopulateBracket` sends it. */
const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
/** The organiser's "Auto-populate bracket", with the page's choice. */
const button = ({ service }: World, dto: Parameters<World['service']['populateBracket']>[1]) =>
  service.populateBracket(T, dto, 'user-1', { seats: 'drop-out' });

/** The stored config the fill wrote: the one `phases` update. */
const configWritten = (w: World) => {
  const updates = writesTo(w.db, 'phases');
  expect(updates).toHaveLength(1);
  return (updates[0]!.row as { config_json: Record<string, unknown> }).config_json;
};

/** The top 3 of each Pool, snake: nine rows in eight places. */
const TOP_3_SEATED = [
  seat('slot-1', 'anna', 'gus'),
  seat('slot-2', 'jade', 'fanny'),
  seat('slot-3', 'eve', 'chloe'),
  seat('slot-4', 'ivan', 'ben'),
];

/** The populate's own read of the bracket, its first read: the stored config comes from it. */
const POPULATE_PHASES_SELECT =
  'id, type, config_json, created_at, tournament_id, tournaments!inner(event_id, entrant_kind, events!inner(organization_id))';

/** The base's calls of the re-fill, table by table in call order (each slot: write, bout read, bout write). */
const REFILL_CALLS = [
  'phases',
  'bracket_slots',
  'matches',
  'phases',
  'registrations',
  'phases',
  ...Array.from({ length: 4 }, () => ['bracket_slots', 'matches', 'matches']).flat(),
  'audit_log',
];

describe('the automatic re-fill keeps the stored top N (Call 1)', () => {
  it('stored top 3: the re-fill seats the top 3 of each Pool', async () => {
    const w = world({ config: TOP_3 });
    await refill(w);
    // Base: the default N 2 (floor(4 × 2 / 3)), TOP_2_SEATED.
    expect(slotWrites(w.db)).toEqual(TOP_3_SEATED);
    // The N comes from the populate's own read of the bracket's config.
    expect(selectsFor(w.db.from, 'phases')[0]).toBe(POPULATE_PHASES_SELECT);
  });

  it('… and the bracket read over its slots says fresh', async () => {
    const filled = world({ config: TOP_3 });
    await refill(filled);
    const after = world({ config: TOP_3, slots: slotsAfter(filled.db, 8) });
    const bracket = await after.service.getTournamentBracket(T);
    // Base: stale, ['slot-1', 'slot-3'] (the fill used 2, the check 3).
    expect(bracket!.seedingDrift).toMatchObject({ state: 'fresh', changedSlotIds: [] });
  });

  it('… and writes the config whole, the N 3 kept', async () => {
    const w = world({ config: TOP_3 });
    await refill(w);
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'top-n-per-pool',
      populateTopNPerPool: 3,
    });
  });

  it('… and its audit line names the N it used', async () => {
    const w = world({ config: TOP_3 });
    await refill(w);
    const audit = writesTo(w.db, 'audit_log');
    expect(audit).toHaveLength(1);
    // Base: topNPerPool null, rankingsCount 6, slotsSeeded 2. Slice 10: the ranking holds the
    // seated only (8, Call 9; rulings 1387, 1392), and the placement's search ran to its end.
    expect((audit[0]!.row as { payload_json: unknown }).payload_json).toEqual({
      seedingMode: 'top-n-per-pool',
      topNPerPool: 3,
      slotsSeeded: 4,
      rankingsCount: 8,
      strategy: 'snake',
      source: 'pool-standings',
      randomSeed: null,
      placementExhaustive: true,
    });
  });

  it('… with no read added: the tables and the functions the base called, in its order', async () => {
    const w = world({ config: TOP_3 });
    await refill(w);
    expect(queriedTables(w.db.from)).toEqual(REFILL_CALLS);
    expect(w.db.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: T }],
      ['stamp_match_rules', { p_tournament_id: T }],
    ]);
  });

  it('a team Tournament: the same stored top 3, in the team columns', async () => {
    const w = world({ config: TOP_3, kind: 'team' });
    await refill(w);
    // Base: the top 2, Anna and Eve facing an empty seed.
    expect(slotWrites(w.db)).toEqual([
      teamSeat('slot-1', 'anna', 'gus'),
      teamSeat('slot-2', 'jade', 'fanny'),
      teamSeat('slot-3', 'eve', 'chloe'),
      teamSeat('slot-4', 'ivan', 'ben'),
    ]);
  });
});

describe('a fill by overall rank forgets the stored N', () => {
  it('stored top 3, the button by overall rank: no N stored', async () => {
    const w = world({ config: TOP_3 });
    await button(w, { seedingMode: 'overall' });
    // Base: populateTopNPerPool 3 kept beside the mode overall.
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'overall',
    });
  });

  it('… and its audit line names no N, though 3 was stored', async () => {
    const w = world({ config: TOP_3 });
    await button(w, { seedingMode: 'overall' });
    expect((writesTo(w.db, 'audit_log')[0]!.row as { payload_json: unknown }).payload_json).toEqual(
      expect.objectContaining({ seedingMode: 'overall', topNPerPool: null }),
    );
  });

  it('then a re-fill: by overall rank, and no N stored', async () => {
    const w = world({ config: { populateSeedingMode: 'overall' } });
    await refill(w);
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'overall',
    });
    expect((writesTo(w.db, 'audit_log')[0]!.row as { payload_json: unknown }).payload_json).toEqual(
      expect.objectContaining({ seedingMode: 'overall', topNPerPool: null }),
    );
  });
});

/** The bracket read's whole answer around its slots and its drift, the fill choice aside. */
const READ_HEAD = {
  phaseId: 'bracket-1',
  phaseType: 'single_elim',
  bracketSize: 8,
  mainBracketSize: 8,
  fighterCount: 0,
  byeCount: 0,
  byeSeedCount: 0,
  playInMatchCount: 0,
  hasPlayInRound: false,
  rounds: 0,
  wbRounds: null,
  lbRounds: null,
  autoAdvance: true,
  grandFinalReset: false,
  secondChanceTarget: 'gold',
  bronzeMatch: false,
  repechageEntrySize: null,
  repechageEntryRound: 1,
  seedingStrategy: 'snake',
  bronzeSlotId: null,
  totalSlots: 4,
  hasPoolPhase: true,
  poolsCompleted: true,
};

/** The bracket read without its slots and its drift: the rest is pinned whole. */
const readHead = async ({ service }: World) => {
  const { slots, seedingDrift, ...head } = (await service.getTournamentBracket(T))!;
  expect(slots).toHaveLength(4);
  expect(seedingDrift).toBeDefined();
  return head;
};

describe('the bracket read sends the stored fill choice (Call 3)', () => {
  it('stored top 3: the mode and the N, beside the rest of the answer', async () => {
    // Base: neither key; the page's form started at "Overall" and an empty box.
    expect(await readHead(world({ config: TOP_3 }))).toEqual({
      ...READ_HEAD,
      populateSeedingMode: 'top-n-per-pool',
      populateTopNPerPool: 3,
    });
  });

  it('stored by overall rank: the mode, and no N', async () => {
    expect(await readHead(world({ config: { populateSeedingMode: 'overall' } }))).toEqual({
      ...READ_HEAD,
      populateSeedingMode: 'overall',
      populateTopNPerPool: null,
    });
  });

  it('a bracket never filled: both null', async () => {
    expect(await readHead(world())).toEqual({
      ...READ_HEAD,
      populateSeedingMode: null,
      populateTopNPerPool: null,
    });
  });
});

describe('a fill that names its N', () => {
  it('stored 3, the button with top 2: every place counts, and 2 stored', async () => {
    const w = world({ config: TOP_3 });
    await button(w, { seedingMode: 'top-n-per-pool', topNPerPool: 2 });
    // Base: TOP_2_SEATED. The next in line takes the empty places (ruling 1387).
    expect(slotWrites(w.db)).toEqual(TOP_3_SEATED);
    expect(configWritten(w)).toMatchObject({ populateTopNPerPool: 2 });
  });

  it('stored 3, the button with top N and an empty box: the top 3 seated and 3 kept (ruling 1379)', async () => {
    const w = world({ config: TOP_3 });
    await button(w, { seedingMode: 'top-n-per-pool' });
    expect(slotWrites(w.db)).toEqual(TOP_3_SEATED);
    expect(configWritten(w)).toMatchObject({ populateTopNPerPool: 3 });
  });

  it('nothing stored, top N with no N: every place counts, and no N stored', async () => {
    const w = world();
    await button(w, { seedingMode: 'top-n-per-pool' });
    // Base: the default N 2, TOP_2_SEATED (ruling 1387).
    expect(slotWrites(w.db)).toEqual(TOP_3_SEATED);
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'top-n-per-pool',
    });
  });
});
