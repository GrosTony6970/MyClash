import { vi } from 'vitest';
import { doubleElimBracket, singleElimBracket } from '@myclash/rules/scheduling';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';

/**
 * Longsword, an individual Tournament: Pools all fought, then a bracket seeded by Pool rank
 * (slice 8, D5; rulings 1342, 1349, 1351, 1354, 1364; Call 90). The overall standings rank Anna
 * 1st … Lena 12th. The slots are the generator's (`singleElimBracket`, `doubleElimBracket`): a
 * bracket of 8 pairs 1 v 8, 4 v 5, 2 v 7, 3 v 6 (slots 1 to 4); a bracket of 4, 1 v 4, 2 v 3.
 * Every table is seeded: `registrations` answers both the out read and the names.
 */

export const T = 't-longsword';
/** The overall Pool rank, Anna 1st … Lena 12th. */
export const FIELD = [
  'anna',
  'ben',
  'chloe',
  'dan',
  'eve',
  'fanny',
  'gus',
  'hana',
  'ivan',
  'jade',
  'karl',
  'lena',
];
export const FOUR = FIELD.slice(0, 4);
/** Who stands in seed order once `name` is no longer ranked. */
export const without = (name: string, field = FIELD) => field.filter((id) => id !== name);

export type BracketType = 'single_elim' | 'double_elim';
type Status = 'registered' | 'withdrawn' | 'disqualified';

const seedOf = (ref: string): number => Number(/^seed (\d+)$/.exec(ref)?.[1]);

/**
 * The first-round slots of a bracket of `size`, each side held by `holders[seed − 1]` (none when
 * the list is shorter): the bracket as a fill left it.
 */
export function r1Slots(
  size: number,
  holders: readonly (string | null)[] = [],
  type: BracketType = 'single_elim',
): SupabaseRow[] {
  const generated = (type === 'double_elim' ? doubleElimBracket(size) : singleElimBracket(size))
    .slots;
  return generated
    .filter((slot) => slot.round === 1)
    .map((slot) => ({
      id: `slot-${slot.position}`,
      phase_id: 'bracket-1',
      round: 1,
      position: slot.position,
      source_a_type: 'seed',
      source_a_ref: slot.homeSource,
      source_b_type: 'seed',
      source_b_ref: slot.awaySource,
      registration_a_id: holders[seedOf(slot.homeSource) - 1] ?? null,
      registration_b_id: holders[seedOf(slot.awaySource) - 1] ?? null,
      team_a_id: null,
      team_b_id: null,
    }));
}

/** Each slot's placeholder bout, not started unless `running` names it. */
const boutsOf = (slots: readonly SupabaseRow[], running: readonly string[]): SupabaseRow[] =>
  slots.map((slot) => ({
    id: `m-${String(slot['position'])}`,
    phase_id: 'bracket-1',
    bracket_slot_id: slot['id'],
    status: running.includes(String(slot['id'])) ? 'running' : 'scheduled',
    red_registration_id: slot['registration_a_id'],
    blue_registration_id: slot['registration_b_id'],
    red_team_id: null,
    blue_team_id: null,
    red_score: 0,
    blue_score: 0,
  }));

interface Setup {
  type?: BracketType;
  size: number;
  /** The overall standings, best first (each a rank of its own). */
  field?: readonly string[];
  /** Top-n per Pool: each Pool's rows, best first. */
  pools?: readonly (readonly string[])[];
  /** What the slots hold now, in seed order; nobody seated by default. */
  stored?: readonly (string | null)[];
  /** The slots, when a story writes them by hand (a reserve). */
  slots?: SupabaseRow[];
  /** Who is out now. */
  out?: Readonly<Record<string, Exclude<Status, 'registered'>>>;
  /** The slot ids whose bout is under way. */
  running?: readonly string[];
  /** A Pool bout back in play. */
  poolsOpen?: boolean;
}

const TOURNAMENT = {
  event_id: 'event-1',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  entrant_kind: 'individual',
};

/** The Pool phase, and the bracket with its Tournament as the populate embeds it. */
const phasesOf = (type: BracketType, size: number): SupabaseRow[] => [
  { id: 'pool-1', tournament_id: T, type: 'pool', config_json: {} },
  {
    id: 'bracket-1',
    tournament_id: T,
    type,
    config_json: { bracketSize: size, seedingStrategy: 'snake' },
    tournaments: { ...TOURNAMENT, events: { organization_id: 'org-1' } },
  },
];

/** The standings service: each Pool's rows, and the overall rows, ranked in turn. */
function standingsOf(field: readonly string[], setup: Setup) {
  const ranked = (ids: readonly string[]) => ids.map((id, i) => ({ rank: i + 1, entrantId: id }));
  const pools = (setup.pools ?? [field]).map((rows, i) => ({
    poolId: `pool-${i + 1}`,
    poolName: `Pool ${i + 1}`,
    status: setup.poolsOpen ? 'running' : 'completed',
    rows: ranked(rows),
  }));
  return {
    getPoolStandings: vi.fn((_id: string, mode: 'by-pool' | 'overall') =>
      Promise.resolve(mode === 'overall' ? { rows: ranked(field) } : { pools }),
    ),
  };
}

/** The world of one story: its tables, the service over them, and the standings it reads. */
export function seedingWorld(setup: Setup) {
  const type = setup.type ?? 'single_elim';
  const field = setup.field ?? (setup.pools ? setup.pools.flat() : FIELD);
  const slots = setup.slots ?? r1Slots(setup.size, setup.stored ?? [], type);
  const db = mockSupabase(
    ...withStampedRules({
      phases: { rows: phasesOf(type, setup.size) },
      bracket_slots: { rows: slots },
      matches: { rows: boutsOf(slots, setup.running ?? []) },
      registrations: {
        rows: field.map((id) => ({
          id,
          tournament_id: T,
          status: setup.out?.[id] ?? 'registered',
        })),
      },
      tournaments: { rows: [{ id: T, ...TOURNAMENT }] },
      audit_log: { rows: [] },
      // The bracket read's pistes and referees: none assigned.
      lices: { rows: [] },
      referee_assignments: { rows: [] },
    }),
  );
  const poolStandings = standingsOf(field, setup);
  const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
  const service = new PhasesService(
    db as never,
    { placeMatches: vi.fn() } as never,
    undefined,
    orgs as never,
    { advanceByeSlots: vi.fn(() => Promise.resolve(false)) } as never,
    poolStandings as never,
  );
  return { db, service };
}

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
/** A bracket of 4 for Anna, Ben, Chloé, Dan: the base's plan. */
export const BASE_4 = [seat('slot-1', 'anna', 'dan'), seat('slot-2', 'ben', 'chloe')];
