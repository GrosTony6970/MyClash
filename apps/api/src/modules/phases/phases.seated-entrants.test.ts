/**
 * The bracket read names the entrants seated in the bracket (slice 10 Call 13; rulings 1390, 1400):
 * every Fighter or team on any side of any slot, in any round, each once, read from the slots the
 * read already holds. The Standings tabs mark each of them "In the bracket". An entrant who
 * advanced is counted once; one placed by hand in a later round is counted too (1400). No read is
 * added. Base: the read sent no `seatedEntrantIds`.
 */
import { describe, expect, it } from 'vitest';
import { queriedTables, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { FIELD, FOUR, seedingWorld, T } from './phases.seeding-out.fixtures';
import { slotsAfter } from './phases.seeding-writes.fixtures';

type Setup = Parameters<typeof seedingWorld>[0];

/** The bracket read over a world. */
const read = async (setup: Setup) => {
  const world = seedingWorld(setup);
  return { world, bracket: (await world.service.getTournamentBracket(T))! };
};

/** A bracket of 10 (two play-in bouts) after the organiser's fill: Anna … Jade seated. */
const filledTen = async () => {
  const filled = seedingWorld({ size: 10 });
  await filled.service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
  return slotsAfter(filled.db, 10);
};
const TEN = FIELD.slice(0, 10);

/** The play-in R0P1's red side won: the round-1 side it feeds now holds her. */
function advanced(slots: SupabaseRow[]): SupabaseRow[] {
  const winner = slots.find((slot) => slot['id'] === 'r0-slot-1')!['registration_a_id'];
  return slots.map((slot) => {
    if (slot['source_a_ref'] === 'winner of R0P1') return { ...slot, registration_a_id: winner };
    if (slot['source_b_ref'] === 'winner of R0P1') return { ...slot, registration_b_id: winner };
    return slot;
  });
}

/** A round-2 slot: Anna advanced into it, and Lena placed beside her by hand (the override). */
const ROUND_2: SupabaseRow = {
  id: 'r2-slot-1',
  phase_id: 'bracket-1',
  round: 2,
  position: 1,
  source_a_type: 'winner',
  source_a_ref: 'winner of R1P1',
  source_b_type: 'winner',
  source_b_ref: 'winner of R1P2',
  registration_a_id: 'anna',
  registration_b_id: 'lena',
  team_a_id: null,
  team_b_id: null,
};

/** The base's reads of the bracket read, in order (`phases.places-empty.test.ts`). */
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

const sorted = (ids: readonly string[]) => [...ids].sort();

describe('the bracket read names the entrants seated in the bracket (1390)', () => {
  it('a bracket of 10 filled: the ten holders of the seed sides of rounds 0 and 1', async () => {
    const { bracket } = await read({ size: 10, slots: await filledTen() });
    // Base: undefined.
    expect(sorted(bracket.seatedEntrantIds)).toEqual(sorted(TEN));
  });

  it('a play-in winner on her round-1 side: counted once', async () => {
    const slots = advanced(await filledTen());
    expect(slots.filter((slot) => slot['round'] === 1).flatMap(Object.values)).toContain(
      slots.find((slot) => slot['id'] === 'r0-slot-1')!['registration_a_id'],
    );
    const { bracket } = await read({ size: 10, slots });
    expect(sorted(bracket.seatedEntrantIds)).toEqual(sorted(TEN));
  });

  it('a round-2 side counts (1400): Lena, placed there by hand, is in; Anna once', async () => {
    const { bracket } = await read({ size: 10, slots: [...(await filledTen()), ROUND_2] });
    // Ruling 1390's first reading (seed sides only): Lena left out.
    expect(sorted(bracket.seatedEntrantIds)).toEqual(sorted([...TEN, 'lena']));
  });

  it('nothing filled: none', async () => {
    const { bracket } = await read({ size: 8 });
    expect(bracket.seatedEntrantIds).toEqual([]);
  });

  it('a team bracket: the team ids', async () => {
    const { bracket } = await read({ kind: 'team', size: 4, field: FOUR, stored: FOUR });
    expect(sorted(bracket.seatedEntrantIds)).toEqual(sorted(FOUR));
  });
});

describe('no read added (Call 13)', () => {
  it('the tables the base read, in its order, the same slot projection, and no function', async () => {
    const { world } = await read({ size: 10, slots: await filledTen() });
    expect(queriedTables(world.db.from)).toEqual(READ_CALLS);
    expect(selectsFor(world.db.from, 'bracket_slots')).toEqual([
      'id, round, position, source_a_type, source_a_ref, source_b_type, source_b_ref, ' +
        'registration_a_id, registration_b_id, ' +
        'team_a:teams!bracket_slots_team_a_id_fkey(id,name,color,logo_url),' +
        'team_b:teams!bracket_slots_team_b_id_fkey(id,name,color,logo_url)',
    ]);
    expect(world.db.rpc.mock.calls).toEqual([]);
  });
});
