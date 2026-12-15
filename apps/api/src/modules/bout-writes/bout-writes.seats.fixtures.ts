/**
 * A team Tournament for the seat edits of the one caller of the Pool writers (slice 9, rulings
 * 1375, 1378). Pool 1 (`pool-a`) and Pool 2 (`pool-b`) of one Pool phase; Lyon Blades, Paris Fers,
 * Nice Lames, Rennes Estocs, Metz Brands and Rouen Taillants. The real `PhasesService` writes its
 * seats and bouts, the real `TeamStatusService` follows, over one database double whose seats and
 * bouts are the ones seeded with the writes applied in order (the double alone keeps a seeded
 * table as it was).
 */
import { vi } from 'vitest';
import {
  mockSupabase,
  queriedTables,
  type RecordedWrite,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { PhasesService } from '../phases/phases.service';
import { owners, T, tournamentTables, UNFOUGHT } from './bout-writes.fixtures';
import { BoutWritesService } from './bout-writes.service';

/** Lyon went out here, before any edit. */
export const OUT_SINCE = '2026-12-10T09:00:00.000Z';
/** Marc put Lyon's bouts back by hand here, in that spell out. */
export const PUT_BACK_AT = '2026-12-10T09:30:00.000Z';
/** When the seeded bouts were made. */
const MADE_BEFORE = '2026-12-09T08:00:00.000Z';
/** When the writer's new bouts are made, by the database's clock. */
export const MADE_AT = '2026-12-10T10:00:00.000Z';

export interface SeatWorld {
  /** The teams in each Pool, in seat order. */
  seats: Record<'pool-a' | 'pool-b', string[]>;
  /** The teams out (withdrawn), each since `OUT_SINCE`. */
  out?: string[];
  /** The teams whose seeded bouts Marc put back by hand: each holds a record voided then. */
  putBack?: string[];
}

const TEAM_IDS = ['lyon', 'paris', 'nice', 'rennes', 'metz', 'rouen'];

/** Does a recorded write's scope take `row`? Only the filters the writers use here are read. */
function scopes(write: RecordedWrite, row: SupabaseRow): boolean {
  return write.filters.every(({ method, args: [column, value] }) => {
    const cell = row[column as string];
    if (method === 'eq') return cell === value;
    if (method === 'in') return (value as unknown[]).includes(cell);
    if (method === 'lt') return String(cell) < String(value);
    throw new Error(`the seat world does not apply a write scoped by ${method}`);
  });
}

/** `seeded` with every write to `table` applied in order; an inserted row is laid over `made(n)`. */
function applied(
  table: string,
  seeded: SupabaseRow[],
  writes: () => RecordedWrite[],
  made: (n: number) => SupabaseRow,
): SupabaseRow[] {
  let rows = seeded;
  let n = 0;
  for (const write of writes().filter((w) => w.table === table)) {
    if (write.op === 'insert') {
      rows = [
        ...rows,
        ...[write.row].flat().map((row) => ({ ...made(++n), ...(row as SupabaseRow) })),
      ];
    } else if (write.op === 'update') {
      rows = rows.map((row) =>
        scopes(write, row) ? { ...row, ...(write.row as SupabaseRow) } : row,
      );
    } else if (write.op === 'delete') {
      rows = rows.filter((row) => !scopes(write, row));
    }
  }
  return rows;
}

/** A Pool row as `getPoolContext` (and the follow's scope read) embeds it. */
const pool = (id: string, name: string, order: number): SupabaseRow => ({
  id,
  name,
  phase_id: 'phase-1',
  sort_order: order,
  phases: {
    id: 'phase-1',
    tournament_id: T,
    tournaments: {
      event_id: 'e-1',
      weapon: null,
      entrant_kind: 'team',
      events: { organization_id: 'org-1' },
    },
  },
});

/** A Pool's seeded bouts: each pair of its seats once, made before the edit. */
function boutsOf(poolId: string, teams: string[]): SupabaseRow[] {
  const pairs = teams.flatMap((red, i) => teams.slice(i + 1).map((blue) => [red, blue]));
  return pairs.map(([red, blue]) => ({
    ...UNFOUGHT,
    id: `${poolId}-${red}-${blue}`,
    phase_id: 'phase-1',
    pool_id: poolId,
    red_team_id: red,
    blue_team_id: blue,
    status: 'scheduled',
    red_score: 0,
    blue_score: 0,
    created_at: MADE_BEFORE,
  }));
}

/** The status record Marc voided by hand to put `bout` back (it stays its team's, auto). */
const voidedRecord = (bout: SupabaseRow, team: string): SupabaseRow => ({
  id: `f-${String(bout['id'])}`,
  match_id: bout['id'],
  tournament_id: T,
  forfeiting_registration_id: null,
  forfeiting_team_id: team,
  auto_created: true,
  voided_by_return: false,
  voided_at: PUT_BACK_AT,
});

/** The seats of `setup`, each embedding its Pool's phase as the seat move reads it. */
const seatsOf = (setup: SeatWorld): SupabaseRow[] =>
  Object.entries(setup.seats).flatMap(([poolId, teams]) =>
    teams.map((team, i) => ({
      id: `seat-${team}`,
      pool_id: poolId,
      registration_id: null,
      team_id: team,
      seed: i + 1,
      pools: { phase_id: 'phase-1', phases: { tournament_id: T } },
    })),
  );

/** The six teams, `out` of them withdrawn since `OUT_SINCE`. */
const teamRows = (out: string[]): SupabaseRow[] =>
  TEAM_IDS.map((id, i) => ({
    id,
    name: id,
    seed: i + 1,
    created_at: '2026-11-01T08:00:00.000Z',
    tournament_id: T,
    color: null,
    logo_url: null,
    out_status: out.includes(id) ? 'withdrawn' : null,
    out_since: out.includes(id) ? OUT_SINCE : null,
  }));

/** The tables of `setup`; its seats and bouts read `writes` back. */
function seatTables(setup: SeatWorld, writes: () => RecordedWrite[]) {
  const seededBouts = Object.entries(setup.seats).flatMap(([poolId, teams]) =>
    boutsOf(poolId, teams),
  );
  const records = seededBouts.flatMap((bout) =>
    (setup.putBack ?? [])
      .filter((team) => bout['red_team_id'] === team || bout['blue_team_id'] === team)
      .map((team) => voidedRecord(bout, team)),
  );
  const made = (n: number) => ({ ...UNFOUGHT, id: `new-${n}`, created_at: MADE_AT });
  const bouts = () => applied('matches', seededBouts, writes, made);
  const tables: Record<string, TableSeed> = {
    ...tournamentTables('team'),
    phases: { rows: [{ id: 'phase-1', tournament_id: T, type: 'pool' }] },
    pools: { rows: [pool('pool-a', 'Pool 1', 0), pool('pool-b', 'Pool 2', 1)] },
    teams: { rows: teamRows(setup.out ?? []) },
    pool_members: {
      get rows() {
        return applied('pool_members', seatsOf(setup), writes, (n) => ({ id: `seat-new-${n}` }));
      },
    },
    matches: {
      get rows() {
        return bouts();
      },
      returning: { created_at: MADE_AT },
    },
    match_forfeits: {
      rows: records,
      returning: (row) => ({ ...row, id: `f-${String(row['match_id'])}` }),
    },
  };
  return { tables, bouts };
}

/** The world: the database, the real writer and owners, and `BoutWritesService` over them. */
export function seatWorld(setup: SeatWorld) {
  let writes: RecordedWrite[] = [];
  const { tables, bouts } = seatTables(setup, () => writes);
  const db = mockSupabase(...withStampedRules(tables));
  writes = db.writes;
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const placement = { placeMatches: vi.fn(async () => undefined) };
  const phases = new PhasesService(db as never, placement as never, undefined, orgs as never);
  const { teams, fighters, completion } = owners(db);
  // How many reads the writer made: the ones after it are the follow's.
  let readsOfWriter = 0;
  for (const name of ['addPoolTeam', 'removePoolMember'] as const) {
    const writer = phases[name].bind(phases);
    vi.spyOn(phases, name).mockImplementation(async (...args: [string, string, string]) => {
      const answer = await writer(...args);
      readsOfWriter = db.from.mock.calls.length;
      return answer as never;
    });
  }
  const boutWrites = new BoutWritesService(
    db as never,
    phases,
    {} as never,
    fighters,
    teams,
    {} as never,
    {} as never,
    {} as never,
  );
  return {
    db,
    orgs,
    teams,
    completion,
    boutWrites,
    bouts,
    /** The bouts of `team` now. */
    boutsOf: (team: string) =>
      bouts().filter((b) => b['red_team_id'] === team || b['blue_team_id'] === team),
    afterWriter: () => queriedTables(db.from).slice(readsOfWriter),
  };
}
