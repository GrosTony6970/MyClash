import type { SupabaseRow } from '../../common/testing/supabase-chain';
import type { RecordedWrite } from '../../common/testing/supabase-chain-internals';
import { teamDoor } from './team-status.fixtures';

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
  /** `tournaments.max_participants`. */
  cap?: number;
  /** `tournaments.format_json`; none: one pool round, then a bracket. */
  format?: object;
  /** `bracket_slots`, as the read of a drawn bracket filters them. */
  slots?: SupabaseRow[];
}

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
      phases: {
        rows: world.phases ?? [{ id: 'p-pool', tournament_id: id, type: 'pool' }],
      },
      tournaments: {
        rows: [
          {
            id,
            event_id: 'e-1',
            penalty_ruleset_id: null,
            forfeit_rules: null,
            max_participants: world.cap ?? null,
            format_json: world.format ?? null,
          },
        ],
      },
      bracket_slots: { rows: world.slots ?? [] },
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
    matches: world.bouts,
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
