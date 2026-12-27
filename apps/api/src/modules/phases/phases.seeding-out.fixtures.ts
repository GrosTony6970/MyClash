import { vi } from 'vitest';
import { doubleElimBracket, singleElimBracket } from '@myclash/rules/scheduling';
import {
  mockSupabase,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';
import { oneRoundAfter, poolRoundsOf } from './ranking-after.fixtures';

/**
 * Longsword, an individual Tournament: Pools all fought, then a bracket seeded by Pool rank
 * (slice 8, D5; rulings 1342, 1349, 1351, 1354, 1364; Call 90). The overall standings rank Anna
 * 1st … Lena 12th. The slots are the generator's (`singleElimBracket`, `doubleElimBracket`): a
 * bracket of 8 pairs 1 v 8, 4 v 5, 2 v 7, 3 v 6 (slots 1 to 4); a bracket of 4, 1 v 4, 2 v 3.
 * Every table is seeded: `registrations` answers both the out read and the names. With
 * `kind: 'team'` (D7) the field are teams and `teams` answers both instead.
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

/**
 * Each slot's placeholder bout, not started unless `running` names it: side `a` red, side `b`
 * blue, or the other way round where `swapped` names the slot (0294 swaps the bout, not its slot).
 * Each holds its rules copy, as every bout does (0229), embedded as the bracket read reads it.
 * A round-1 bout is `m-N`, another round's `m-r<round>-N`.
 */
export const boutsOf = (
  slots: readonly SupabaseRow[],
  running: readonly string[],
  swapped: readonly string[],
): SupabaseRow[] =>
  slots.map((slot) => {
    const [red, blue] = swapped.includes(String(slot['id'])) ? ['b', 'a'] : ['a', 'b'];
    return {
      id: `m-${slot['round'] === 1 ? '' : `r${String(slot['round'])}-`}${String(slot['position'])}`,
      phase_id: 'bracket-1',
      bracket_slot_id: slot['id'],
      status: running.includes(String(slot['id'])) ? 'running' : 'scheduled',
      started_at: null,
      red_registration_id: slot[`registration_${red}_id`],
      blue_registration_id: slot[`registration_${blue}_id`],
      red_team_id: slot[`team_${red}_id`] ?? null,
      blue_team_id: slot[`team_${blue}_id`] ?? null,
      red_score: 0,
      blue_score: 0,
      match_rules: { ruleset_config: {} },
    };
  });

export interface Setup {
  type?: BracketType;
  size: number;
  /** The overall standings, best first (each a rank of its own). */
  field?: readonly string[];
  /** Who is exactly level with the one above in the overall standings. */
  level?: string;
  /** Each Pool's rows, best first: a fill by overall rank (default) or by Pool place reads them. */
  pools?: readonly (readonly string[])[];
  /** What the slots hold now, in seed order; nobody seated by default. */
  stored?: readonly (string | null)[];
  /** The slots, when a story writes them by hand (a reserve). */
  slots?: SupabaseRow[];
  /** Who is out now. */
  out?: Readonly<Record<string, Exclude<Status, 'registered'>>>;
  /** The slot ids whose bout is under way. */
  running?: readonly string[];
  /** The slot ids whose bout holds its sides swapped, as 0294 leaves it. */
  swapped?: readonly string[];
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
  /** The entrants' seeds (Registrations or teams), seed 1 first; the field's order by default. */
  seeds?: readonly string[];
  /** Registrations of the Tournament outside the field, by status (a waitlist entry). */
  others?: Readonly<Record<string, string>>;
  /**
   * A team Tournament (D7): the field are teams, seeded as `seeds` says, each with one rated Slot
   * holder; the slots and bouts hold them in the team columns, with the bracket read's embeds.
   */
  kind?: 'team';
  /** When each out entrant went out (ruling 1365); by default `OUT_SINCE`, after the bracket. */
  outSince?: Readonly<Record<string, string>>;
  /** The bracket phase's `created_at`; `MADE_AT` by default. */
  madeAt?: string;
  /** More of the bracket's stored config: a fill's stored choice (`populateSeedingMode` …). */
  config?: Readonly<Record<string, unknown>>;
}

/** When the bracket phase was created (ruling 1365). */
export const MADE_AT = '2026-11-01T12:00:00.000Z';
/** A time after the bracket was made: an out entrant's by default. */
export const OUT_SINCE = '2026-11-01T14:00:00.000Z';
/** A time before the bracket was made. */
export const BEFORE_MADE = '2026-11-01T09:00:00.000Z';

export const tournamentOf = (setup: Setup) => ({
  event_id: 'event-1',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  entrant_kind: setup.kind ?? 'individual',
});

/** The Pool phase, and the bracket with its Tournament as the populate embeds it. */
export const phasesOf = (type: BracketType, size: number, setup: Setup): SupabaseRow[] => [
  ...(setup.noPools ? [] : [{ id: 'pool-1', tournament_id: T, type: 'pool', config_json: {} }]),
  {
    id: 'bracket-1',
    tournament_id: T,
    created_at: setup.madeAt ?? MADE_AT,
    type,
    config_json: {
      bracketSize: size,
      seedingStrategy: setup.strategy ?? 'snake',
      ...(setup.randomSeed === undefined ? {} : { seedingRandomSeed: setup.randomSeed }),
      ...setup.config,
    },
    tournaments: { ...tournamentOf(setup), events: { organization_id: 'org-1' } },
  },
];

/**
 * A Registration of the field: seeded and rated in field order, Anna seed 1 and the best; out with
 * its time when `status` is an out one (0240).
 */
const registrationOf = (
  id: string,
  index: number,
  status: string,
  outSince?: string,
): SupabaseRow => ({
  id,
  tournament_id: T,
  status,
  out_since: status === 'withdrawn' || status === 'disqualified' ? (outSince ?? OUT_SINCE) : null,
  seed: index + 1,
  bib_number: null,
  persons: { hema_ratings_id: `h-${id}`, global_persons: null },
});

/**
 * A team of the field: seed `index + 1`, its one Slot holder rated as `registrationOf`'s
 * Fighter; out with its time when `status` names it.
 */
const teamOf = (id: string, index: number, status: string, outSince?: string): SupabaseRow => ({
  id,
  tournament_id: T,
  seed: index + 1,
  created_at: '2026-11-01T08:00:00.000Z',
  out_status: status === 'registered' ? null : status,
  out_since: status === 'registered' ? null : (outSince ?? OUT_SINCE),
  name: id,
  slug: id,
  size: 1,
  color: null,
  logo_url: null,
  team_slots: [
    {
      id: `seat-${id}`,
      position: 1,
      person_id: `p-${id}`,
      is_captain: false,
      retired_at: null,
      persons: {
        given_name: id,
        family_name: 'X',
        global_person_id: null,
        hema_ratings_id: `h-${id}`,
      },
    },
  ],
});

/** A team bracket's slot: its holders in the team columns, and the embeds the bracket read reads. */
function asTeamSlot(slot: SupabaseRow): SupabaseRow {
  const a = (slot['team_a_id'] ?? slot['registration_a_id'] ?? null) as string | null;
  const b = (slot['team_b_id'] ?? slot['registration_b_id'] ?? null) as string | null;
  const embed = (id: string | null) => (id ? { id, name: id, color: null, logo_url: null } : null);
  const sides = { team_a_id: a, team_b_id: b, team_a: embed(a), team_b: embed(b) };
  return { ...slot, registration_a_id: null, registration_b_id: null, ...sides };
}

/** HEMA Ratings: the field's, best first (2000, 1990, …). */
const hemaRatingsOf = (field: readonly string[]) => ({
  resolveWeightedRatings: vi.fn((ids: string[]) =>
    Promise.resolve(
      new Map(ids.map((hemaId) => [hemaId, 2000 - 10 * field.indexOf(hemaId.slice(2))])),
    ),
  ),
});

/** The Swiss standings, over and ranked in field order. */
const swissOf = (field: readonly string[], level?: string) => ({
  getSwissStandings: vi.fn(() =>
    Promise.resolve({
      phaseId: 'swiss-1',
      finalized: true,
      roundCount: 3,
      roundsCompleted: 3,
      rows: field.map((id, i) => ({
        rank: i + 1,
        entrantId: id,
        displayName: id,
        levelWithAbove: id === level,
      })),
    }),
  ),
});

/** The ranking after the last pool round: each Pool's rows, and the overall rows, in turn. */
export function poolRoundsFor(field: readonly string[], setup: Setup) {
  const pools = (setup.pools ?? [field]).map((ids, i) => ({
    poolId: `pool-${i + 1}`,
    ids,
    status: setup.poolsOpen ? ('in_progress' as const) : ('completed' as const),
  }));
  const after = oneRoundAfter(field, pools);
  const rows = after.rows.map((row) => ({
    ...row,
    levelWithAbove: row.entrantId === setup.level,
  }));
  return poolRoundsOf({ ...after, rows, commonRows: rows });
}

/**
 * The field's table: a team Tournament's teams, else the Registrations (and `others`). A team
 * Tournament has no Registration: a read of one is a fault of the story.
 */
export function entrantTables(setup: Setup, field: readonly string[]): Record<string, TableSeed> {
  const statusOf = (id: string) => setup.out?.[id] ?? 'registered';
  const seedIndex = (id: string, i: number) => {
    const at = setup.seeds ? setup.seeds.indexOf(id) : i;
    if (at < 0) throw new Error(`Setup.seeds names no ${id}`);
    return at;
  };
  if (setup.kind === 'team') {
    const teams = field.map((id, i) =>
      teamOf(id, seedIndex(id, i), statusOf(id), setup.outSince?.[id]),
    );
    return { teams: { rows: teams } };
  }
  const others = Object.entries(setup.others ?? {});
  return {
    registrations: {
      rows: [
        ...field.map((id, i) =>
          registrationOf(id, seedIndex(id, i), statusOf(id), setup.outSince?.[id]),
        ),
        ...others.map(([id, status]) => registrationOf(id, field.length, status)),
      ],
    },
  };
}

/** The world of one story: its tables, the service over them, and the standings it reads. */
export function seedingWorld(setup: Setup) {
  const type = setup.type ?? 'single_elim';
  const field = setup.field ?? (setup.pools ? setup.pools.flat() : FIELD);
  const held = setup.slots ?? r1Slots(setup.size, setup.stored ?? [], type);
  const slots = setup.kind === 'team' ? held.map(asTeamSlot) : held;
  const db = mockSupabase(
    ...withStampedRules({
      phases: { rows: phasesOf(type, setup.size, setup) },
      bracket_slots: { rows: slots },
      matches: { rows: boutsOf(slots, setup.running ?? [], setup.swapped ?? []) },
      ...entrantTables(setup, field),
      tournaments: { rows: [{ id: T, weapon: 'longsword', ...tournamentOf(setup) }] },
      audit_log: { rows: [] },
      // The bracket read's pistes and referees: none assigned.
      lices: { rows: [] },
      referee_assignments: { rows: [] },
    }),
  );
  const poolRounds = poolRoundsFor(field, setup);
  const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
  // The ratings and the Swiss standings only where the strategy reads them: the bracket read
  // paints ratings when it can, and the D5 stories pin its reads.
  const service = new PhasesService(
    db as never,
    { placeMatches: vi.fn() } as never,
    setup.strategy === 'by-rating' ? (hemaRatingsOf(field) as never) : undefined,
    orgs as never,
    { advanceByeSlots: vi.fn(() => Promise.resolve(false)) } as never,
    poolRounds as never,
    setup.strategy === 'by-swiss-rank' ? (swissOf(field, setup.level) as never) : undefined,
  );
  return { db, service, poolRounds };
}
