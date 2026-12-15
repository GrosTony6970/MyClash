/**
 * The reseed is a fill (ruling 1391; item 17, fault 3; slice 10 Calls 3-6): "Re-seed Round 1"
 * runs `populateBracket` with the strategy the organiser picks, the stored fill choice, and the
 * button's seats. So it seats what the fill seats, stores its strategy (and a fresh draw's seed)
 * before any slot, advances the byes, waits for the Pools as the fill does, and the automatic
 * re-fill after it keeps what it did. Longsword, a bracket of 8. Each case says what the base
 * answered.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queriedTables, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import type { SeedingStrategy } from './dto/reseed-bracket.dto';
import { byeWorld } from './phases.bye-follow.fixtures';
import { FIELD, FOUR, seedingWorld, T } from './phases.seeding-out.fixtures';
import { BASE_8, seat, slotsAfter, slotWrites, teamSeat } from './phases.seeding-writes.fixtures';

type Setup = Parameters<typeof seedingWorld>[0];
type World = Pick<ReturnType<typeof seedingWorld>, 'db' | 'service'>;

/** "Re-seed Round 1" with the organiser's pick. */
const reseed = ({ service }: World, strategy: SeedingStrategy) =>
  service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy });
/** The automatic re-fill, as `maybePopulateBracket` sends it after a Pool bout. */
const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
/** The organiser's "Auto-populate bracket". */
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });

/** The stored config a story wrote: its one `phases` update. */
const configWritten = ({ db }: World) => {
  const updates = writesTo(db, 'phases');
  expect(updates).toHaveLength(1);
  return (updates[0]!.row as { config_json: Record<string, unknown> }).config_json;
};

/** The same story's world after its writes: the slots it wrote, the config it stored. */
const after = (world: World, setup: Setup) =>
  seedingWorld({ ...setup, config: configWritten(world), slots: slotsAfter(world.db, 8) });

afterEach(() => {
  vi.restoreAllMocks();
});

/** Story A (recon A Q3): three Pools of four; the stored fill choice is by Pool place. */
const STORY_A: Setup = {
  size: 8,
  pools: [
    ['anna', 'ben', 'chloe', 'dan'],
    ['eve', 'fanny', 'gus', 'hana'],
    ['ivan', 'jade', 'karl', 'lena'],
  ],
  config: { populateSeedingMode: 'by-pool-place' },
};
/** Every place of the three Pools, in their order: E5 (`phases.populate-stored-mode.test.ts`). */
const E5 = [
  seat('slot-1', 'anna', 'gus'),
  seat('slot-2', 'jade', 'fanny'),
  seat('slot-3', 'eve', 'chloe'),
  seat('slot-4', 'ivan', 'ben'),
];

/** Story B: the Pools fought; the Registration seeds are the reverse of the Pool rank. */
const STORY_B: Setup = { size: 8, seeds: [...FIELD].reverse() };

describe('the reseed seats what the fill seats', () => {
  it('story A, "by Pool rank": the stored choice, by Pool place', async () => {
    const world = seedingWorld(STORY_A);
    await reseed(world, 'by-pool-rank');
    // Base: the overall rank, BASE_8 (Anna … Hana).
    expect(slotWrites(world.db)).toEqual(E5);
    expect(configWritten(world)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'by-pool-rank',
      populateSeedingMode: 'by-pool-place',
    });
  });

  it('story A: the bracket read over the reseeded slots says fresh', async () => {
    const world = seedingWorld(STORY_A);
    await reseed(world, 'by-pool-rank');
    const bracket = await after(world, STORY_A).service.getTournamentBracket(T);
    // Base: stale (the slots by overall rank, the stored choice by Pool place).
    expect(bracket!.seedingDrift).toMatchObject({ state: 'fresh', changedSlotIds: [] });
  });

  it('story B, "Standard" with Pools: the Pool rank, not the Registration seeds', async () => {
    const world = seedingWorld(STORY_B);
    await reseed(world, 'snake');
    // Base: by Registration seed, Lena at seed 1.
    expect(slotWrites(world.db)).toEqual(BASE_8);
  });

  it('a team Tournament, "Standard" with Pools: the Pool rank, not the team seeds', async () => {
    const world = seedingWorld({ kind: 'team', size: 4, field: FOUR, seeds: [...FOUR].reverse() });
    await reseed(world, 'snake');
    // Base: by team seed, Dan at seed 1 (slot-1 Dan v Anna, slot-2 Chloé v Ben).
    expect(slotWrites(world.db)).toEqual([
      teamSeat('slot-1', 'anna', 'dan'),
      teamSeat('slot-2', 'ben', 'chloe'),
    ]);
  });

  it('the pick, not the stored strategy: a bracket drawn at random, reseeded by seed', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const world = seedingWorld({ size: 8, noPools: true, strategy: 'random', randomSeed: 7 });
    await reseed(world, 'snake');
    // As the base: by Registration seed, Anna 1 … Hana 8.
    expect(slotWrites(world.db)).toEqual(BASE_8);
  });

  it.each([
    ['story A', STORY_A, 'by-pool-rank'],
    ['story B', STORY_B, 'snake'],
  ] as const)(
    '%s: the automatic re-fill after it writes the same slots',
    async (_, setup, pick) => {
      const world = seedingWorld(setup);
      await reseed(world, pick);
      const later = after(world, setup);
      await refill(later);
      // Base: A's re-fill wrote the Pool places over the overall rank; B's the Pool rank over the seeds.
      expect(slotWrites(later.db)).toEqual(slotWrites(world.db));
    },
  );
});

describe('the reseed waits for the Pools, as the fill does (Calls 5, 6)', () => {
  it('a Pool bout back in play: 409 pools_not_finished, and nothing written', async () => {
    const world = seedingWorld({ size: 8, poolsOpen: true });
    const refusal = await reseed(world, 'snake').catch((err: unknown) => err);
    // Base: eight slot writes by Registration seed.
    expect(refusal).toMatchObject({
      status: 409,
      response: { message: 'Pools have not finished yet', reason: 'pools_not_finished' },
    });
    expect(world.db.writes).toEqual([]);
  });

  it('the fill’s own 409 names its reason, its message unchanged', async () => {
    const world = seedingWorld({ ...STORY_A, poolsOpen: true });
    const refusal = await button(world).catch((err: unknown) => err);
    // Base: the response { message, error, statusCode }, no reason.
    expect(refusal).toMatchObject({ status: 409, message: 'Pools have not finished yet' });
    expect((refusal as { getResponse(): unknown }).getResponse()).toEqual({
      message: 'Pools have not finished yet',
      reason: 'pools_not_finished',
    });
  });
});

describe('the reseed does what the fill does after the slots', () => {
  it('advances the byes: Anna replaced, Ben takes her place in round 2', async () => {
    const world = byeWorld({
      size: 8,
      legacy: 6,
      noPools: true,
      field: FIELD.slice(0, 7),
      stored: FIELD.slice(0, 6),
      round2: { 'r2-slot-1': { a: 'anna' } },
      out: { anna: 'withdrawn' },
    });
    await reseed(world, 'snake');
    // Base: no round-2 write (the reseed never advanced its byes).
    expect(slotWrites(world.db).filter(([slotId]) => slotId === 'r2-slot-1')).toEqual([
      ['r2-slot-1', { registration_a_id: 'ben', team_a_id: null }],
    ]);
  });

  it('writes the audit line of a reseed, with the fill’s payload', async () => {
    const world = seedingWorld(STORY_B);
    await reseed(world, 'snake');
    const audit = writesTo(world.db, 'audit_log').map((write) => write.row);
    // Base: payload { strategy, r1SlotCount, randomSeed }. Its emptySeats: slice 10 Call 12.
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'phase.bracket_reseeded',
        entity_type: 'phase',
        entity_id: 'bracket-1',
        payload_json: {
          seedingMode: 'overall',
          slotsSeeded: 4,
          emptySeats: 0,
          rankingsCount: 12,
          strategy: 'snake',
          source: 'pool-standings',
          randomSeed: null,
        },
      }),
    ]);
  });

  it('reads what the fill reads, and no config read of its own', async () => {
    const world = seedingWorld(STORY_B);
    await reseed(world, 'snake');
    const eachSlot = ['bracket_slots', 'matches', 'matches'];
    // Base: phases, bracket_slots, matches, registrations (the seeds), phases (the config
    // read), then each slot's write, bout read, bout write, then the config write, audit_log.
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the phase and its kind
      'phases', // the bracket and its stored choice
      'bracket_slots', // its first-round slots
      'matches', // a first-round bout started?
      'phases', // the Pool phase
      'registrations', // who is out
      'phases', // the config, written first
      ...eachSlot,
      ...eachSlot,
      ...eachSlot,
      ...eachSlot,
      'audit_log',
    ]);
    expect(selectsFor(world.db.from, 'phases')).toEqual([
      'id, tournament_id, type, created_at, tournaments(event_id, entrant_kind, events(organization_id))',
      'id, type, config_json, created_at, tournament_id, tournaments!inner(event_id, entrant_kind, events!inner(organization_id))',
      'id, round, drawn_at, config_json',
    ]);
    expect(selectsFor(world.db.from, 'registrations')).toEqual(['id, out_since']);
    expect(world.db.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: T }],
      ['stamp_match_rules', { p_tournament_id: T }],
    ]);
  });
});

describe('a reseed by draw draws fresh and stores it first (Race 3)', () => {
  const DRAWN: Setup = { size: 8, noPools: true, strategy: 'random', randomSeed: 7 };

  it('stores the fresh seed, not the stored 7, and the re-fill replays its draw', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const world = seedingWorld(DRAWN);
    await reseed(world, 'random');
    const fresh = Math.floor(0.25 * 0x7fffffff);
    expect(configWritten(world)).toEqual({
      bracketSize: 8,
      seedingStrategy: 'random',
      seedingRandomSeed: fresh,
      populateSeedingMode: 'overall',
    });
    const later = after(world, DRAWN);
    // A draw of its own would now differ: the re-fill holds only by replaying the stored seed.
    vi.mocked(Math.random).mockReturnValue(0.75);
    await refill(later);
    expect(slotWrites(later.db)).toEqual(slotWrites(world.db));
  });
});
