/**
 * The crews of an Event's Pools and bouts as the Pools page, the print pack and the piste
 * tablet's Pool list show them (`PhasesService.listPoolsWithMatches`).
 *
 * A duty has two shapes: a Pool row (`scope_type='pool'`), for every bout of the Pool, and a bout
 * row (`scope_type='match'`), for one bout. Who referees a bout is `winningAssignmentRows`'s
 * answer, role by role, as on every other screen (ruling 1064).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { fetchRefereeSkillIndex, inRoleOrder } from '../matches/referee-assignment-index';
import { poolCrewRows, winningAssignmentRows } from '../matches/resolve-match-referees';

/** One referee in one role. The skill's name and colour ride along: a role id is no label. */
export interface PoolCrewMember {
  role: string;
  refereeId: string;
  /** Blank when no name is known: the page words it (`nameOrUnknown`), never the id. */
  refereeName: string;
  roleLabel: string;
  roleColor: string;
}

interface PoolCrewRow extends PoolCrewMember {
  scopeType: string;
  matchId: string | null;
  poolId: string | null;
  liceId: null;
}

type GlobalPersonEmbed = {
  display_name: string | null;
  given_name: string | null;
  family_name: string | null;
};

type RawCrewRow = {
  id: string;
  scope_type: string;
  match_id: string | null;
  pool_id: string | null;
  role: string;
  person_id: string;
  /** One row or an array of one, as PostgREST resolves the relation: both are read. */
  global_persons: GlobalPersonEmbed | GlobalPersonEmbed[] | null;
};

/**
 * Every Pool and bout duty of the Event, every page, with names. The embed is `global_persons` (0063): there
 * is no key to `persons`, and PostgREST refuses that embed.
 */
export async function readPoolCrews(db: SupabaseClient, eventId: string): Promise<PoolCrewRow[]> {
  const rows = await readEveryRowOfListOrFault<RawCrewRow>(
    'the read of referee_assignments',
    ['pool', 'match'],
    (scopes) =>
      db
        .from('referee_assignments')
        .select(
          'id, scope_type, match_id, pool_id, role, person_id, global_persons(display_name, given_name, family_name)',
        )
        .eq('event_id', eventId)
        .in('scope_type', scopes),
  );
  // One read of the skills for the whole Event, by the piste screen's own helper.
  const skillById = await fetchRefereeSkillIndex(
    db,
    rows.map((row) => row.role).filter((role) => !!role),
  );
  return inRoleOrder(rows, skillById).map((row) => {
    const person = Array.isArray(row.global_persons)
      ? (row.global_persons[0] ?? null)
      : row.global_persons;
    const name =
      person?.display_name ?? [person?.given_name, person?.family_name].filter(Boolean).join(' ');
    const skill = skillById.get(row.role);
    return {
      scopeType: row.scope_type,
      matchId: row.match_id,
      poolId: row.pool_id,
      liceId: null,
      role: row.role,
      refereeId: row.person_id,
      refereeName: name.trim(),
      // A deleted skill still has to show: its id beats a blank chip.
      roleLabel: skill?.name ?? row.role,
      roleColor: skill?.color ?? 'slate',
    };
  });
}

/** The people of `rows`, each once per role. */
function membersOf(rows: readonly PoolCrewRow[]): PoolCrewMember[] {
  const byKey = new Map<string, PoolCrewMember>();
  for (const { role, refereeId, refereeName, roleLabel, roleColor } of rows) {
    byKey.set(`${role}\x00${refereeId}`, { role, refereeId, refereeName, roleLabel, roleColor });
  }
  return [...byKey.values()];
}

/** Who referees one bout: two people in one role are two. */
export function crewOfBout(
  rows: readonly PoolCrewRow[],
  matchId: string,
  poolId: string | null,
): PoolCrewMember[] {
  return membersOf(winningAssignmentRows(rows, { matchId, poolId, liceId: null }));
}

/**
 * Who referees the Pool, for its header: everybody on one of its live bouts, as the public Pools page
 * says it (`poolCrewRows`). Paul keeps nine bouts when one is given to Marc: both are there.
 */
export function crewOfPool(
  rows: readonly PoolCrewRow[],
  poolId: string,
  boutIds: readonly string[],
): PoolCrewMember[] {
  return membersOf(poolCrewRows(rows, poolId, boutIds));
}
