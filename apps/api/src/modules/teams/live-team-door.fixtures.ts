import type { SupabaseRow, TableSeed } from '../../common/testing/supabase-chain';
import type { RecordedWrite } from '../../common/testing/supabase-chain-internals';
import type { TeamOutStatus } from '@myclash/types/team-out';
import {
  bout,
  LYON,
  lyonRow,
  lyonsRecord,
  PARIS_FORFEITED,
  teamDoor,
} from './team-status.fixtures';

/**
 * The team status door over tables that KEEP what a press writes, so a check and then the press can be
 * asked of the same rows. A seeded table of the double answers a write but keeps the row as it was: here
 * each write recorded is applied before the next query. `teams` answers its compare-and-write from the
 * row, as `writeTeamOut` reads it back.
 */
export interface LiveWorld {
  teams: SupabaseRow[];
  bouts: SupabaseRow[];
  forfeits: SupabaseRow[];
  phases?: SupabaseRow[];
  /** The Pools; by default one of each Pool phase, `poolIdOf` it, which its Matches are in. */
  pools?: SupabaseRow[];
  /** More columns of the Tournament. */
  tournament?: SupabaseRow;
  /** More tables. */
  more?: Readonly<Record<string, TableSeed>>;
  /** `tournaments.max_participants`. */
  cap?: number;
  /** `tournaments.format_json`; none: one pool round, then a bracket. */
  format?: object;
  /** `bracket_slots`, as the read of a drawn bracket filters them. */
  slots?: SupabaseRow[];
}

/** A team of the Tournament, named by its id: in, or out since. */
export const teamRow = (
  id: string,
  status: TeamOutStatus | null = null,
  since: string | null = null,
) => ({ ...lyonRow(status, since), id, name: id });

/** Lyon's live status record on `matchId`, against `winner`. */
export const lyonsRecordOn = (matchId: string, winner: string, over: SupabaseRow = {}) =>
  lyonsRecord({
    id: `f-${matchId}`,
    match_id: matchId,
    winner_team_id: winner,
    resulting_match_state: { ...PARIS_FORFEITED, winner_team_id: winner },
    ...over,
  });
/** The Match that record forfeited. */
export const lyonsForfeited = (matchId: string, opponent: string, over: SupabaseRow = {}) =>
  bout(matchId, LYON, opponent, { ...PARIS_FORFEITED, winner_team_id: opponent, ...over });

export const poolIdOf = (phaseId: unknown) => `pool-of-${String(phaseId)}`;

type Filter = { method: string; args: readonly unknown[] };

/** Whether `row` is one a write hit, by the filters the door's writes use. */
function isHit(row: SupabaseRow, filters: readonly Filter[]): boolean {
  return filters.every(({ method, args: [column, value] }) => {
    const held = row[String(column)] ?? null;
    if (method === 'eq' || method === 'is') return held === (value ?? null);
    if (method === 'in') return (value as unknown[]).includes(held);
    if (method === 'select') return true;
    throw new Error(`live-team-door: a write filtered by ${method} is not played`);
  });
}

type Rows = Record<string, SupabaseRow[]>;

const phasesOf = (world: LiveWorld): SupabaseRow[] =>
  world.phases ?? [{ id: 'p-pool', tournament_id: world.teams[0]!['tournament_id'], type: 'pool' }];

/** The Matches with their Pool, and the columns of their phase that a read filters on. */
const boutsOf = (world: LiveWorld): SupabaseRow[] =>
  world.bouts.map((bout) => {
    const phase = phasesOf(world).find((one) => one['id'] === bout['phase_id']) ?? {};
    return {
      pool_id: phase['type'] === 'pool' ? poolIdOf(phase['id']) : null,
      'phases.tournament_id': phase['tournament_id'],
      'phases.type': phase['type'],
      ...bout,
    };
  });

const poolsOf = (world: LiveWorld): SupabaseRow[] =>
  world.pools ??
  phasesOf(world)
    .filter((phase) => phase['type'] === 'pool')
    .map(({ id }) => ({ id: poolIdOf(id), phase_id: id, tier: null }));

/** The door over `rows`, which it reads as they are at each query. */
function doorOver(rows: Rows, world: LiveWorld) {
  const id = world.teams[0]!['tournament_id'];
  return teamDoor({
    teams: [],
    more: {
      teams: { rows: rows['teams']! },
      matches: { rows: rows['matches']! },
      match_forfeits: {
        rows: rows['match_forfeits']!,
        returning: (row) => ({ ...row, id: `f-${String(row['match_id'])}` }),
      },
      phases: { rows: phasesOf(world) },
      pools: { rows: poolsOf(world) },
      tournaments: {
        rows: [
          {
            id,
            event_id: 'e-1',
            status: 'published',
            penalty_ruleset_id: null,
            forfeit_rules: null,
            max_participants: world.cap ?? null,
            format_json: world.format ?? null,
            ...world.tournament,
          },
        ],
      },
      bracket_slots: { rows: world.slots ?? [] },
      level_picks: { rows: [] },
      ...world.more,
    },
  });
}

/** One recorded write done to `rows`. */
function applyWrite(rows: Rows, { table, op, row, filters }: RecordedWrite) {
  const held = rows[table];
  if (!held) return;
  if (op === 'insert') {
    const made = row as SupabaseRow;
    held.push({ voided_at: null, ...made, id: `f-${String(made['match_id'])}-new` });
  }
  if (op !== 'update') return;
  for (const hit of held.filter((one) => isHit(one, filters))) Object.assign(hit, row);
}

/** `teams.update(…).eq(…).select(…).maybeSingle()`: the row after the write, or none. */
const teamWriteOn = (teams: SupabaseRow[]) => (change: SupabaseRow) => {
  const filters: Filter[] = [];
  const chain: Record<string, unknown> = {
    maybeSingle: async () => {
      const hit = teams.find((one) => isHit(one, filters));
      if (hit) Object.assign(hit, change);
      return { data: hit ? { ...hit } : null, error: null };
    },
    select: () => chain,
  };
  for (const method of ['eq', 'is']) {
    chain[method] = (...args: unknown[]) => {
      filters.push({ method, args });
      return chain;
    };
  }
  return chain;
};

export function liveTeamDoor(world: LiveWorld) {
  const rows: Rows = structuredClone({
    teams: world.teams,
    matches: boutsOf(world),
    match_forfeits: world.forfeits,
  });
  const door = doorOver(rows, world);
  const { db } = door;
  const plain = db.service.from.getMockImplementation()!;
  let applied = 0;
  db.service.from.mockImplementation((table: string) => {
    for (; applied < db.writes.length; applied += 1) applyWrite(rows, db.writes[applied]!);
    const chain = plain(table);
    if (table === 'teams') Object.assign(chain, { update: teamWriteOn(rows['teams']!) });
    return chain;
  });
  return { ...door, rows };
}
