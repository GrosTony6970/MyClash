/**
 * The bracket's stored fill choice (slice 9, Bug 1; Calls 1, 3; slice 10 Call 7, ruling 1393). The
 * automatic re-fill after a Pool bout sends no choice (`match-completion.service.ts`
 * `maybePopulateBracket`: `populateBracket(T, {}, 'system', …)`): it fills with the stored mode.
 * The fill choice is the mode only, "By Pool place" or "Overall rank": there is no N any more, and
 * an N stored before is left as it was and never read. Three Pools of four, a bracket of 8: Pool 1
 * Anna, Ben, Chloé, Dan; Pool 2 Eve, Fanny, Gus, Hana; Pool 3 Ivan, Jade, Karl, Lena. Each case
 * where the base answered otherwise says what it answered.
 */
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { queriedTables, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { seedingWorld, T } from './phases.seeding-out.fixtures';
import { BASE_8, seat, slotsAfter, slotWrites, teamSeat } from './phases.seeding-writes.fixtures';

const POOLS = [
  ['anna', 'ben', 'chloe', 'dan'],
  ['eve', 'fanny', 'gus', 'hana'],
  ['ivan', 'jade', 'karl', 'lena'],
] as const;
const BY_PLACE = { populateSeedingMode: 'by-pool-place' } as const;
/** By Pool place, with an N 1 stored before ruling 1393. */
const BY_PLACE_OLD_N = { populateSeedingMode: 'by-pool-place', populateTopNPerPool: 1 } as const;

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
const auditPayload = (w: World) => {
  const audit = writesTo(w.db, 'audit_log');
  expect(audit).toHaveLength(1);
  return (audit[0]!.row as { payload_json: unknown }).payload_json;
};

/** E5: every place of the three Pools, in their order; three Pools keep Pool-mates apart. */
const E5 = [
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

describe('the automatic re-fill keeps the stored mode (Call 1)', () => {
  it('stored by Pool place: the re-fill seats E5', async () => {
    const w = world({ config: BY_PLACE });
    await refill(w);
    expect(slotWrites(w.db)).toEqual(E5);
    // The mode comes from the populate's own read of the bracket's config.
    expect(selectsFor(w.db.from, 'phases')[0]).toBe(POPULATE_PHASES_SELECT);
  });

  it('… and the bracket read over its slots says fresh', async () => {
    const filled = world({ config: BY_PLACE });
    await refill(filled);
    const after = world({ config: BY_PLACE, slots: slotsAfter(filled.db, 8) });
    const bracket = await after.service.getTournamentBracket(T);
    expect(bracket!.seedingDrift).toMatchObject({ state: 'fresh', changedSlotIds: [] });
  });

  it('… and writes the config whole: the mode, and no N', async () => {
    const w = world({ config: BY_PLACE });
    await refill(w);
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'by-pool-place',
    });
  });

  it('… and its audit line names no N', async () => {
    const w = world({ config: BY_PLACE });
    await refill(w);
    // Base: topNPerPool null beside the mode (ruling 1393 removes the key); no emptySeats (1387).
    expect(auditPayload(w)).toEqual({
      seedingMode: 'by-pool-place',
      slotsSeeded: 4,
      emptySeats: 0,
      rankingsCount: 8,
      strategy: 'snake',
      source: 'pool-standings',
      randomSeed: null,
      placementExhaustive: true,
    });
  });

  it('… with no read added: the tables and the functions the base called, in its order', async () => {
    const w = world({ config: BY_PLACE });
    await refill(w);
    expect(queriedTables(w.db.from)).toEqual(REFILL_CALLS);
    expect(w.db.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: T }],
      ['stamp_match_rules', { p_tournament_id: T }],
    ]);
  });

  it('a team Tournament: the same stored mode, in the team columns', async () => {
    const w = world({ config: BY_PLACE, kind: 'team' });
    await refill(w);
    expect(slotWrites(w.db)).toEqual([
      teamSeat('slot-1', 'anna', 'gus'),
      teamSeat('slot-2', 'jade', 'fanny'),
      teamSeat('slot-3', 'eve', 'chloe'),
      teamSeat('slot-4', 'ivan', 'ben'),
    ]);
  });
});

describe('an N stored before ruling 1393 is left, never read (Call 7)', () => {
  it('stored by Pool place with N 1: the re-fill seats E5, and writes the N back as it was', async () => {
    const w = world({ config: BY_PLACE_OLD_N });
    await refill(w);
    // Base: the N was read (inert since ruling 1387): the same seats.
    expect(slotWrites(w.db)).toEqual(E5);
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'by-pool-place',
      populateTopNPerPool: 1,
    });
  });

  it('… and the button by overall rank leaves it too', async () => {
    const w = world({ config: BY_PLACE_OLD_N });
    await button(w, { seedingMode: 'overall' });
    // Base: the fill by overall rank deleted the stored N.
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'overall',
      populateTopNPerPool: 1,
    });
  });
});

describe('a fill by overall rank', () => {
  it('stored by Pool place, the button by overall rank: the overall seats, the mode overall stored', async () => {
    const w = world({ config: BY_PLACE });
    await button(w, { seedingMode: 'overall' });
    expect(slotWrites(w.db)).toEqual(BASE_8);
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'overall',
    });
  });

  it('then a re-fill: by overall rank, its audit line whole', async () => {
    const w = world({ config: { populateSeedingMode: 'overall' } });
    await refill(w);
    expect(slotWrites(w.db)).toEqual(BASE_8);
    // Base: no emptySeats (ruling 1387: a full fill counts none).
    expect(auditPayload(w)).toEqual({
      seedingMode: 'overall',
      slotsSeeded: 4,
      emptySeats: 0,
      rankingsCount: 12,
      strategy: 'snake',
      source: 'pool-standings',
      randomSeed: null,
    });
  });

  it('a mode stored before the rename (Named 1): the re-fill fills by overall rank, and says so', async () => {
    const w = world({ config: { populateSeedingMode: 'top-n-per-pool' } });
    const answer = await refill(w);
    expect(slotWrites(w.db)).toEqual(BASE_8);
    // Base: the old value in the answer, the config and the audit line (it filled by overall rank).
    expect(answer.seedingMode).toBe('overall');
    expect(configWritten(w)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'snake',
      populateSeedingMode: 'overall',
    });
    expect(auditPayload(w)).toMatchObject({ seedingMode: 'overall', rankingsCount: 12 });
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
  // The world's slots hold nobody: nobody is in the bracket (ruling 1390).
  seatedEntrantIds: [],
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

/**
 * The world's slots hold nobody, and a stored mode says a fill has run (Call 12): its eight places
 * count as empty. Never filled, none is counted. Base (each case): no emptySeats (ruling 1387).
 */
const ALL_EMPTY = { emptySeats: 8 };

describe('the bracket read sends the stored fill choice (Call 3)', () => {
  it('stored by Pool place: the mode, beside the rest of the answer', async () => {
    // Base: populateTopNPerPool null beside the mode (ruling 1393 removes the key).
    expect(await readHead(world({ config: BY_PLACE }))).toEqual({
      ...READ_HEAD,
      ...ALL_EMPTY,
      populateSeedingMode: 'by-pool-place',
    });
  });

  it('an N stored before: not sent', async () => {
    // Base: populateTopNPerPool 1.
    expect(await readHead(world({ config: BY_PLACE_OLD_N }))).toEqual({
      ...READ_HEAD,
      ...ALL_EMPTY,
      populateSeedingMode: 'by-pool-place',
    });
  });

  it('stored by overall rank: the mode', async () => {
    expect(await readHead(world({ config: { populateSeedingMode: 'overall' } }))).toEqual({
      ...READ_HEAD,
      ...ALL_EMPTY,
      populateSeedingMode: 'overall',
    });
  });

  it('a mode stored before the rename (Named 1): overall, as the fill reads it', async () => {
    // Base: 'top-n-per-pool', a mode the fill no longer knows.
    const w = world({ config: { populateSeedingMode: 'top-n-per-pool' } });
    expect(await readHead(w)).toEqual({
      ...READ_HEAD,
      ...ALL_EMPTY,
      populateSeedingMode: 'overall',
    });
  });

  it('a bracket never filled: null, and nothing counted', async () => {
    expect(await readHead(world())).toEqual({
      ...READ_HEAD,
      emptySeats: 0,
      populateSeedingMode: null,
    });
  });
});

// A standings read that fails is not "the Pools are finished": the gate is not known (0313, Task 2).
describe('the bracket read when the Pool standings cannot be read', () => {
  it('says the Pools gate is not known, never finished', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const w = world();
    w.poolStandings.getPoolStandings.mockRejectedValue(new Error('the read of matches: timeout'));
    expect(await readHead(w)).toMatchObject({ hasPoolPhase: true, poolsCompleted: null });
  });
});
