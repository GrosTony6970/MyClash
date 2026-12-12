import { scopedTo, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { r1Slots, type seedingWorld } from './phases.seeding-out.fixtures';

/**
 * What a story's fill wrote to the bracket's slots, and the writes the stories expect
 * (`phases.seeding-out.fixtures.ts` holds the world they run in). Imported by tests and nothing
 * else.
 */

type Db = ReturnType<typeof seedingWorld>['db'];

/** The first-round slots of a bracket of `size` as a story's fill left them: what it wrote. */
export function slotsAfter(db: Db, size: number): SupabaseRow[] {
  const written = new Map(
    writesTo(db, 'bracket_slots').map((write) => [scopedTo(write, 'id'), write.row as SupabaseRow]),
  );
  return r1Slots(size).map((slot) => ({ ...slot, ...written.get(slot['id']) }));
}

/** One slot write as the fill makes it: both columns of each side, the team ones cleared. */
export const seat = (slotId: string, a: string | null, b: string | null) => [
  slotId,
  { registration_a_id: a, team_a_id: null, registration_b_id: b, team_b_id: null },
];

/** The slot writes of the story, in order, each with the slot it scoped. */
export const slotWrites = (db: Db) =>
  writesTo(db, 'bracket_slots').map((write) => [scopedTo(write, 'id'), write.row]);

/** A bracket of 8 seeded by the overall rank, nobody out: the base's plan. */
export const BASE_8 = [
  seat('slot-1', 'anna', 'hana'),
  seat('slot-2', 'dan', 'eve'),
  seat('slot-3', 'ben', 'gus'),
  seat('slot-4', 'chloe', 'fanny'),
];
/** Anna (1st) replaced: Ben 1 … Ivan 8. */
export const ANNA_REPLACED = [
  seat('slot-1', 'ben', 'ivan'),
  seat('slot-2', 'eve', 'fanny'),
  seat('slot-3', 'chloe', 'hana'),
  seat('slot-4', 'dan', 'gus'),
];
/** Ben (2nd) replaced: Chloé takes seed 2, every seed below moves up one, Ivan 8. */
export const BEN_REPLACED = [
  seat('slot-1', 'anna', 'ivan'),
  seat('slot-2', 'eve', 'fanny'),
  seat('slot-3', 'chloe', 'hana'),
  seat('slot-4', 'dan', 'gus'),
];
/** Chloé (3rd) replaced: Dan takes seed 3, every seed below moves up one, Ivan 8. */
export const CHLOE_REPLACED = [
  seat('slot-1', 'anna', 'ivan'),
  seat('slot-2', 'eve', 'fanny'),
  seat('slot-3', 'ben', 'hana'),
  seat('slot-4', 'dan', 'gus'),
];
/** One slot write of a team bracket: the team columns, the Registration ones cleared. */
export const teamSeat = (slotId: string, a: string | null, b: string | null) => [
  slotId,
  { registration_a_id: null, team_a_id: a, registration_b_id: null, team_b_id: b },
];

/** A bracket of 4 for Anna, Ben, Chloé, Dan: the base's plan. */
export const BASE_4 = [seat('slot-1', 'anna', 'dan'), seat('slot-2', 'ben', 'chloe')];
