/**
 * A fill's byes make round 2 follow the seed holder (item 17, fault 1; slice 10 Call 1). The fill
 * writes round 1, then the real `advanceByeSlots` reads it back (`byeWorld`'s `live` double): a
 * replaced Fighter leaves round 2 for the one now on her seed, and a bye seed the fill left empty
 * empties the round-2 side it feeds (Context 19). Each case says what the base answered.
 */
import { describe, expect, it } from 'vitest';
import { scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { FIELD, T } from './phases.seeding-out.fixtures';
import { seat, slotWrites } from './phases.seeding-writes.fixtures';
import { byeWorld } from './phases.bye-follow.fixtures';

type World = ReturnType<typeof byeWorld>;

/** The automatic re-fill, as `maybePopulateBracket` sends it after a Pool bout. */
const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
/** The organiser's "Auto-populate bracket". */
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });

const roundTwoWrites = (world: World) =>
  slotWrites(world.db).filter(([slotId]) => String(slotId).startsWith('r2-'));

/**
 * Longsword, straight to a bracket of 8 typed for 6 (two byes: seeds 1 and 2). The last fill
 * seated Anna … Fanny, and the byes put Anna (seed 1) and Ben (seed 2) in round 2; Anna is
 * withdrawn since, Gus waits.
 */
const annaInRoundTwo = () =>
  byeWorld({
    size: 8,
    legacy: 6,
    noPools: true,
    field: FIELD.slice(0, 7),
    stored: FIELD.slice(0, 6),
    round2: { 'r2-slot-1': { a: 'anna' }, 'r2-slot-2': { a: 'ben' } },
    out: { anna: 'withdrawn' },
  });

describe('a fill makes round 2 follow the seed holder of each bye', () => {
  it('Anna replaced (Gus seated): Ben and Chloé move up a seed, and round 2 follows', async () => {
    const world = annaInRoundTwo();
    await button(world);
    expect(slotWrites(world.db).slice(0, 4)).toEqual([
      seat('slot-1', 'ben', null),
      seat('slot-2', 'eve', 'fanny'),
      seat('slot-3', 'chloe', null),
      seat('slot-4', 'dan', 'gus'),
    ]);
    // Ben replaces Anna, Chloé replaces Ben. Base: none (Anna and Ben stayed in round 2).
    expect(roundTwoWrites(world)).toEqual([
      ['r2-slot-1', { registration_a_id: 'ben', team_a_id: null }],
      ['r2-slot-2', { registration_a_id: 'chloe', team_a_id: null }],
    ]);
  });

  // Green before and after: the follow writes only a change.
  it('the re-fill keeps Anna seated (she went out after the fill): round 2 is not written', async () => {
    const world = annaInRoundTwo();
    await refill(world);
    expect(slotWrites(world.db)[0]).toEqual(seat('slot-1', 'anna', null));
    expect(roundTwoWrites(world)).toEqual([]);
  });

  it('a bye seed left empty (Ben moved to the waitlist) empties its round-2 side', async () => {
    const world = byeWorld({
      size: 8,
      legacy: 6,
      noPools: true,
      field: ['anna'],
      stored: ['anna', 'ben'],
      others: { ben: 'waitlist' },
      round2: { 'r2-slot-2': { a: 'ben' } },
    });
    await button(world);
    expect(slotWrites(world.db)[2]).toEqual(seat('slot-3', null, null));
    // Base: none (Ben stayed in round 2).
    expect(roundTwoWrites(world)).toEqual([
      ['r2-slot-1', { registration_a_id: 'anna', team_a_id: null }],
      ['r2-slot-2', { registration_a_id: null, team_a_id: null }],
    ]);
  });
});

/**
 * Ruling 1398 for the bye follow: five in a bracket of 8 (seeds 1-3 have byes), so round 2's
 * second bout is Ben v Chloé from the first fill; Marc swapped it (red Chloé, blue Ben). A fill
 * that keeps all five seats leaves round 2 alone.
 */
describe('a bye follow keeps the colours of a round-2 bout whose two entrants stay', () => {
  const swappedRoundTwo = () =>
    byeWorld({
      size: 8,
      legacy: 5,
      noPools: true,
      field: FIELD.slice(0, 5),
      stored: FIELD.slice(0, 5),
      round2: { 'r2-slot-1': { a: 'anna' }, 'r2-slot-2': { a: 'ben', b: 'chloe' } },
      swapped: ['r2-slot-2'],
    });

  it.each([
    ['the automatic re-fill', refill],
    ['the organiser’s button', button],
  ])('%s: Chloé keeps red', async (_, fill) => {
    const world = swappedRoundTwo();
    await fill(world);
    expect(roundTwoWrites(world)).toEqual([]);
    // Base: m-r2-slot-2 written back in slot order (red Ben, blue Chloé), once per bye feeding it.
    const swappedBoutWrites = writesTo(world.db, 'matches').filter(
      (write) => scopedTo(write, 'id') === 'm-r2-slot-2',
    );
    expect(swappedBoutWrites).toEqual([]);
  });
});
