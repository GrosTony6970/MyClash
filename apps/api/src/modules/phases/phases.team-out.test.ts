/**
 * A team bracket filled by Pool rank while a team is out (slice 8, D7; rulings 1342, 1349, 1351,
 * 1364, 1365; Call 90): an out team gives its seat only when a team still in can take it; the seats
 * keep the rank order; the automatic re-fill keeps a seated out team, the organiser's button does
 * not; a team out before the bracket was made gives its seat before one out since. The overall
 * standings rank Lyon 1st, Paris, Nice, Metz, Rouen, Lille. A bracket of 4 pairs seed 1 v 4
 * (slot 1) and 2 v 3 (slot 2). Each case where the base answered otherwise says what it answered.
 */
import { describe, expect, it } from 'vitest';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { filtersFor, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { BEFORE_MADE, seedingWorld, T } from './phases.seeding-out.fixtures';
import { slotsAfter, slotWrites, teamSeat } from './phases.seeding-writes.fixtures';

type World = ReturnType<typeof seedingWorld>;

const SIX = ['lyon', 'paris', 'nice', 'metz', 'rouen', 'lille'];
const FOUR_TEAMS = SIX.slice(0, 4);
/** A bracket of 4 seeded by rank, Lyon at 1: Lyon v Metz, Paris v Nice (the base's plan). */
const LYON_SEATED = [teamSeat('slot-1', 'lyon', 'metz'), teamSeat('slot-2', 'paris', 'nice')];
/** Lyon replaced: Paris 1, Nice 2, Metz 3, Rouen 4. */
const LYON_REPLACED = [teamSeat('slot-1', 'paris', 'rouen'), teamSeat('slot-2', 'nice', 'metz')];

const teams = (field: readonly string[], more: Parameters<typeof seedingWorld>[0] = { size: 4 }) =>
  seedingWorld({ ...more, kind: 'team', field });
const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
async function driftOf(world: World) {
  return (await world.service.getTournamentBracket(T))!.seedingDrift;
}

describe('by Pool rank: an out team gives its seat to a team still in (ruling 1364)', () => {
  it('four teams, Lyon (1st) out before the fill: nobody can replace it, Lyon v Metz', async () => {
    const world = teams(FOUR_TEAMS, { size: 4, out: { lyon: 'withdrawn' } });
    await refill(world);
    // As the base. Marc forfeits Lyon's bout by hand (1340).
    expect(slotWrites(world.db)).toEqual(LYON_SEATED);
  });

  it('six teams, Lyon out before the fill: Paris, Nice, Metz, Rouen', async () => {
    const world = teams(SIX, { size: 4, out: { lyon: 'withdrawn' } });
    await refill(world);
    // Base: LYON_SEATED.
    expect(slotWrites(world.db)).toEqual(LYON_REPLACED);
  });

  it('Lyon brought back before any first-round bout: the re-fill seats it at 1, Rouen leaves', async () => {
    const world = teams(SIX, { size: 4, stored: ['paris', 'nice', 'metz', 'rouen'] });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(LYON_SEATED);
  });
});

describe('ruling 1365: a team out before the bracket was made gives its seat first', () => {
  /** Five teams, Lyon out before the bracket, Nice out since: one seat for the two. */
  const LYON_AND_NICE = {
    size: 4,
    out: { lyon: 'withdrawn', nice: 'withdrawn' },
    outSince: { lyon: BEFORE_MADE },
  } as const;
  /** Nice keeps the seat: Paris 1, Nice 2, Metz 3, Rouen 4. */
  const NICE_KEPT = [teamSeat('slot-1', 'paris', 'rouen'), teamSeat('slot-2', 'nice', 'metz')];
  const FIVE = SIX.slice(0, 5);

  it('Lyon out before, Nice out after, one seat for the two: Nice keeps it, Lyon is not seated', async () => {
    const world = teams(FIVE, LYON_AND_NICE);
    await refill(world);
    // By rank alone Lyon (1st) would keep the seat: Lyon v Rouen, Paris v Metz.
    expect(slotWrites(world.db)).toEqual(NICE_KEPT);
  });

  it('the reseed by Pool rank: the same story, Nice keeps the seat', async () => {
    const world = teams(FIVE, LYON_AND_NICE);
    await world.service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'by-pool-rank' });
    expect(slotWrites(world.db)).toEqual(NICE_KEPT);
  });

  it('the drift check: Nice holds the seat the fill gave it, fresh', async () => {
    const filled = teams(FIVE, LYON_AND_NICE);
    await refill(filled);
    const world = teams(FIVE, { ...LYON_AND_NICE, slots: slotsAfter(filled.db, 4) });
    expect(await driftOf(world)).toEqual({
      state: 'fresh',
      source: 'pool-standings',
      changedSlotIds: [],
      blockingMatchIds: [],
    });
  });
});

describe('the automatic re-fill keeps a seated out team (ruling 1351)', () => {
  it('six teams, Lyon out after the fill, a Pool bout completed again: Lyon keeps seed 1', async () => {
    const world = teams(SIX, { size: 4, stored: SIX, out: { lyon: 'withdrawn' } });
    await refill(world);
    expect(slotWrites(world.db)).toEqual(LYON_SEATED);
  });

  it('the button: six teams, Lyon replaced; four, nobody can replace it', async () => {
    const six = teams(SIX, { size: 4, stored: SIX, out: { lyon: 'withdrawn' } });
    await button(six);
    expect(slotWrites(six.db)).toEqual(LYON_REPLACED);

    const four = teams(FOUR_TEAMS, { size: 4, stored: FOUR_TEAMS, out: { lyon: 'withdrawn' } });
    await button(four);
    expect(slotWrites(four.db)).toEqual(LYON_SEATED);
  });
});

describe('the drift check for teams (ruling 1349)', () => {
  const FRESH = { state: 'fresh', source: 'pool-standings', changedSlotIds: [] };

  it('(b) Lyon out after the populate, seated at seed 1: fresh, no banner', async () => {
    const world = teams(SIX, { size: 4, stored: SIX, out: { lyon: 'withdrawn' } });
    expect(await driftOf(world)).toMatchObject(FRESH);
  });

  it('(a) Lyon out before: the fill replaced it, the drift over what it wrote is fresh', async () => {
    const out = { lyon: 'withdrawn' } as const;
    const filled = teams(SIX, { size: 4, out });
    await refill(filled);
    const world = teams(SIX, { size: 4, slots: slotsAfter(filled.db, 4), out });
    expect(await driftOf(world)).toMatchObject(FRESH);
  });

  it('(a′) four teams, Lyon out before and seated (nobody to replace it): fresh', async () => {
    const out = { lyon: 'withdrawn' } as const;
    const filled = teams(FOUR_TEAMS, { size: 4, out });
    await refill(filled);
    const world = teams(FOUR_TEAMS, { size: 4, slots: slotsAfter(filled.db, 4), out });
    expect(await driftOf(world)).toMatchObject(FRESH);
  });

  it('(c) Lyon replaced by the fill, brought back after a bout started: stale', async () => {
    const stored = ['paris', 'nice', 'metz', 'rouen'];
    const world = teams(SIX, { size: 4, stored, running: ['slot-1'] });
    expect(await driftOf(world)).toEqual({
      state: 'stale',
      source: 'pool-standings',
      changedSlotIds: ['slot-1', 'slot-2'],
      blockingMatchIds: ['m-1'],
    });
  });
});

describe('the out read of a team Tournament (Call 90)', () => {
  it('nobody out: the base’s tables plus the one `teams` out read', async () => {
    const world = teams(SIX, { size: 4 });
    await refill(world);

    // Each slot: its write, its bout read, its bout's write.
    const eachSlot = ['bracket_slots', 'matches', 'matches'];
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the bracket
      'bracket_slots', // its first-round slots
      'matches', // a first-round bout started?
      'phases', // the Pool phase
      'teams', // NEW: who is out, how "nobody" is known
      'phases', // the config, written first
      ...eachSlot,
      ...eachSlot,
      'audit_log',
    ]);
    expect(selectsFor(world.db.from, 'teams')).toEqual(['id, out_since']);
    expect(filtersFor(world.db.from, 'teams', 'eq')).toEqual([['tournament_id', T]]);
    expect(filtersFor(world.db.from, 'teams', 'not')).toEqual([['out_status', 'is', null]]);
    expect(filtersFor(world.db.from, 'teams', 'order')).toEqual([['id', { ascending: true }]]);
    expect(filtersFor(world.db.from, 'teams', 'limit')).toEqual([[READ_PAGE]]);
    expect(selectsFor(world.db.from, 'phases')[0]).toBe(
      'id, type, config_json, created_at, tournament_id, tournaments!inner(event_id, entrant_kind, events!inner(organization_id))',
    );
    expect(slotWrites(world.db)).toEqual(LYON_SEATED);
  });

  it('the bracket read reads the bracket’s time with it', async () => {
    const world = teams(SIX, { size: 4, stored: SIX });
    await driftOf(world);
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the bracket, with its time
      'bracket_slots', // its slots, the team sides embedded
      'matches', // the bouts of the slots
      'matches', // each bout's board
      'tournaments', // the kind, the weapon, the Event
      'lices', // the piste names
      'referee_assignments', // the crews
      'phases', // the Pool phase (the gate)
      'teams', // the drift's out read: who is out, and since when (1365)
    ]);
    expect(selectsFor(world.db.from, 'phases')[0]).toBe('id, type, config_json, created_at');
    expect(selectsFor(world.db.from, 'teams')).toEqual(['id, out_since']);
  });
});
