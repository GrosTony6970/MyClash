/**
 * The bracket read's "out of date" check while a Fighter is out (slice 8, D5; rulings 1349, 1354,
 * 1364; Call 90): an out Fighter still seated is ranked as in, so nobody going out after the fill
 * makes a bracket stale; an out Fighter the fill replaced is ranked as the fill ranked her. Twelve
 * Fighters, a bracket of 8, unless a case says four.
 */
import { describe, expect, it } from 'vitest';
import { queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { FIELD, FOUR, r1Slots, seedingWorld, T, without } from './phases.seeding-out.fixtures';
import { slotsAfter } from './phases.seeding-writes.fixtures';

const ALL_FOUR = ['slot-1', 'slot-2', 'slot-3', 'slot-4'];

/** The automatic fill after the last Pool bout. */
const refill = ({ service }: ReturnType<typeof seedingWorld>) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });

async function driftOf(world: ReturnType<typeof seedingWorld>) {
  const bracket = await world.service.getTournamentBracket(T);
  return bracket!.seedingDrift;
}

/** The out read: the one `registrations` read that selects the id and the out time. */
const outReads = (world: ReturnType<typeof seedingWorld>) =>
  selectsFor(world.db.from, 'registrations').filter((select) => select === 'id, out_since');

// Hana and Ivan, 8th and 9th, are exactly level for the last seat. The page said that the bracket
// "re-seeds itself": it waits for the organiser.
describe('the drift check when Fighters are level for the last seat', () => {
  it('says so while the bracket can still be filled, and nothing once a bout of it started', async () => {
    const level = { size: 8, stored: FIELD, level: 'ivan' } as const;
    expect(await driftOf(seedingWorld(level))).toMatchObject({ state: 'level' });
    const running = seedingWorld({ ...level, running: ['slot-1'] });
    expect(await driftOf(running)).toMatchObject({ state: 'not-applicable' });
  });
});

describe('the drift check ranks a seated out Fighter as in (ruling 1349)', () => {
  it('(a) Anna withdrawn before the fill, replaced (Ben 1 … Ivan 8): fresh', async () => {
    const out = { anna: 'withdrawn' } as const;
    const filled = seedingWorld({ size: 8, out });
    await refill(filled);
    expect(slotsAfter(filled.db, 8)).toEqual(r1Slots(8, without('anna')));

    const world = seedingWorld({ size: 8, slots: slotsAfter(filled.db, 8), out });
    // Base: stale, every slot changed (its plan seats Anna).
    expect(await driftOf(world)).toEqual({
      state: 'fresh',
      source: 'pool-standings',
      changedSlotIds: [],
      blockingMatchIds: [],
    });
  });

  it('(a′) 4 for a bracket of 4, Anna withdrawn before the fill and seated at 1: fresh', async () => {
    const setup = { size: 4, field: FOUR, out: { anna: 'withdrawn' } } as const;
    const filled = seedingWorld(setup);
    await refill(filled);
    expect(slotsAfter(filled.db, 4)).toEqual(r1Slots(4, FOUR));

    const world = seedingWorld({ ...setup, slots: slotsAfter(filled.db, 4) });
    expect(await driftOf(world)).toMatchObject({ state: 'fresh', changedSlotIds: [] });
  });

  it('(b) Anna withdrawn after the fill, seated at 1: fresh, no banner', async () => {
    const world = seedingWorld({ size: 8, stored: FIELD, out: { anna: 'withdrawn' } });
    // As at the base. Ranked as movable, she would be replaced and every seed moved: stale.
    expect(await driftOf(world)).toEqual({
      state: 'fresh',
      source: 'pool-standings',
      changedSlotIds: [],
      blockingMatchIds: [],
    });
  });

  it('(c) Anna replaced by the fill, then brought back: stale, every slot whose plan moved', async () => {
    // Out after her Pool was fought: nothing to give back, the Pools stay completed.
    const world = seedingWorld({ size: 8, stored: without('anna'), running: ['slot-1'] });
    expect(await driftOf(world)).toEqual({
      state: 'stale',
      source: 'pool-standings',
      changedSlotIds: ALL_FOUR,
      blockingMatchIds: ['m-1'],
    });
  });

  it('(c) brought back WITH forfeits to give back: her Pool is open again, pending', async () => {
    const world = seedingWorld({ size: 8, stored: without('anna'), poolsOpen: true });
    expect(await driftOf(world)).toMatchObject({ state: 'pending', changedSlotIds: [] });
    expect(outReads(world)).toEqual([]);
  });

  it('(d) nobody out: the base’s answer, and the out read runs once', async () => {
    // Ben and Chloé swapped in the slots, slot 1's bout under way.
    const stored = ['anna', 'chloe', 'ben', ...FIELD.slice(3)];
    const world = seedingWorld({ size: 8, stored, running: ['slot-1'] });
    expect(await driftOf(world)).toEqual({
      state: 'stale',
      source: 'pool-standings',
      changedSlotIds: ['slot-3', 'slot-4'],
      blockingMatchIds: ['m-1'],
    });
    expect(outReads(world)).toEqual(['id, out_since']);
  });

  it('a reserve on Anna’s slot, Anna out by her no-show: stale, as at the base', async () => {
    const slots = r1Slots(8, FIELD);
    slots[0] = { ...slots[0], registration_a_id: 'mia' };
    const world = seedingWorld({ size: 8, slots, out: { anna: 'withdrawn' } });
    // The state, not the count: the base names slot 1 only, the new rule every slot.
    expect((await driftOf(world)).state).toBe('stale');
  });
});

describe('ruling 1354: a double-elimination bracket’s drift is the base’s', () => {
  it('Anna out and seated: fresh; Anna out and not seated: stale', async () => {
    const seated = seedingWorld({
      type: 'double_elim',
      size: 8,
      stored: FIELD,
      out: { anna: 'withdrawn' },
    });
    expect(await driftOf(seated)).toMatchObject({ state: 'fresh', changedSlotIds: [] });

    const unseated = seedingWorld({
      type: 'double_elim',
      size: 8,
      stored: without('anna'),
      out: { anna: 'withdrawn' },
    });
    expect(await driftOf(unseated)).toMatchObject({
      state: 'stale',
      changedSlotIds: ALL_FOUR,
    });
    expect(outReads(unseated)).toEqual([]);
  });
});

describe('the bracket read with the Pools completed and nobody out (Call 90)', () => {
  it('reads the base’s tables plus the one out read', async () => {
    const world = seedingWorld({ size: 8, stored: FIELD });
    await driftOf(world);
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the bracket
      'bracket_slots',
      'matches', // its bouts, in pieces
      'matches',
      'registrations', // the names, in pieces
      'registrations',
      'tournaments',
      'lices',
      'referee_assignments',
      'phases', // the Pool gate
      'registrations', // NEW: who is out, how "nobody" is known
    ]);
    expect(outReads(world)).toEqual(['id, out_since']);
  });
});
