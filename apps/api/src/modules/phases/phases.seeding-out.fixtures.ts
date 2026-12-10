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
 * The seeded slots of a bracket of `size`, round 0 (a play-in, `r0-slot-N`) and round 1
 * (`slot-N`), each seed side held by `holders[seed − 1]` (none when the list is shorter; a
 * `winner of R0Px` side, none): the bracket as a fill left it.
 */
export function r1Slots(
  size: number,
  holders: readonly (string | null)[] = [],
  type: BracketType = 'single_elim',
): SupabaseRow[] {
  const generated = (type === 'double_elim' ? doubleElimBracket(size) : singleElimBracket(size))
    .slots;
  return generated
    .filter((slot) => slot.round <= 1)
    .map((slot) => ({
      id: slot.round === 0 ? `r0-slot-${slot.position}` : `slot-${slot.position}`,
      phase_id: 'bracket-1',
      round: slot.round,
      position: slot.position,
      source_a_type: slot.sourceAType,
      source_a_ref: slot.homeSource,
      source_b_type: slot.sourceBType,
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
  /**
   * The bracket's seeding strategy (D6): `snake` (by default) seeds by Pool rank, or by stored
   * seed with no Pool phase. Rated and seeded in field order: Anna the best, seed 1.
   */
  strategy?: 'snake' | 'by-rating' | 'random' | 'by-swiss-rank';
  /** The draw's stored seed. */
  randomSeed?: number;
  /** No Pool phase: the bracket is seeded straight from the Registrations. */
  noPools?: boolean;
  /** Registrations of the Tournament outside the field, by status (a waitlist entry). */
  others?: Readonly<Record<string, string>>;
}

const TOURNAMENT = {
  event_id: 'event-1',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  entrant_kind: 'individual',
};

/** The Pool phase, and the bracket with its Tournament as the populate embeds it. */
const phasesOf = (type: BracketType, size: number, setup: Setup): SupabaseRow[] => [
  ...(setup.noPools ? [] : [{ id: 'pool-1', tournament_id: T, type: 'pool', config_json: {} }]),
  {
    id: 'bracket-1',
    tournament_id: T,
    type,
    config_json: {
      bracketSize: size,
      seedingStrategy: setup.strategy ?? 'snake',
      ...(setup.randomSeed === undefined ? {} : { seedingRandomSeed: setup.randomSeed }),
    },
    tournaments: { ...TOURNAMENT, events: { organization_id: 'org-1' } },
  },
];

/** A Registration of the field: seeded and rated in field order, Anna seed 1 and the best. */
const registrationOf = (id: string, index: number, status: string): SupabaseRow => ({
  id,
  tournament_id: T,
  status,
  seed: index + 1,
  bib_number: null,
  persons: { hema_ratings_id: `h-${id}`, global_persons: null },
});

/** HEMA Ratings: the field's, best first (2000, 1990, …). */
const hemaRatingsOf = (field: readonly string[]) => ({
  resolveWeightedRatings: vi.fn((ids: string[]) =>
    Promise.resolve(
      new Map(ids.map((hemaId) => [hemaId, 2000 - 10 * field.indexOf(hemaId.slice(2))])),
    ),
  ),
});

/** The Swiss standings, over and ranked in field order. */
const swissOf = (field: readonly string[]) => ({
  getSwissStandings: vi.fn(() =>
    Promise.resolve({
      phaseId: 'swiss-1',
      finalized: true,
      roundCount: 3,
      roundsCompleted: 3,
      rows: field.map((id, i) => ({ rank: i + 1, entrantId: id, displayName: id })),
    }),
  ),
});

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
      phases: { rows: phasesOf(type, setup.size, setup) },
      bracket_slots: { rows: slots },
      matches: { rows: boutsOf(slots, setup.running ?? []) },
      registrations: {
        rows: [
          ...field.map((id, i) => registrationOf(id, i, setup.out?.[id] ?? 'registered')),
          ...Object.entries(setup.others ?? {}).map(([id, status]) =>
            registrationOf(id, field.length, status),
          ),
        ],
      },
      tournaments: { rows: [{ id: T, weapon: 'longsword', ...TOURNAMENT }] },
      audit_log: { rows: [] },
      // The bracket read's pistes and referees: none assigned.
      lices: { rows: [] },
      referee_assignments: { rows: [] },
    }),
  );
  const poolStandings = standingsOf(field, setup);
  const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
  // The ratings and the Swiss standings only where the strategy reads them: the bracket read
  // paints ratings when it can, and the D5 stories pin its reads.
  const service = new PhasesService(
    db as never,
    { placeMatches: vi.fn() } as never,
    setup.strategy === 'by-rating' ? (hemaRatingsOf(field) as never) : undefined,
    orgs as never,
    { advanceByeSlots: vi.fn(() => Promise.resolve(false)) } as never,
    poolStandings as never,
    setup.strategy === 'by-swiss-rank' ? (swissOf(field) as never) : undefined,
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
