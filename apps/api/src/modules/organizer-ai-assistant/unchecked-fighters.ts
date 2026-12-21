import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { inListChunks } from '../../common/postgrest-in-list';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { storedKind } from '../events/tournament-kind';
import { teamRostersOf, uncheckedTeamIdsOf } from '../teams/team-roster-read';

/**
 * The rule-8 notice of the assistant's referee drafts (CLAUDE.md rule 8; ADR-016; slice 1c-2a,
 * call 9). A draft that assigns a referee to a Pool with a team seat, or to a bout with a team
 * side, says so on screen when MyClash cannot check that team's Fighters: `uncheckedTeam`, the one
 * owner of that answer. A team whose seats are all named and linked gives no notice. The notice
 * blocks nothing.
 */

const logger = new Logger('DraftsUncheckedFighters');

/**
 * The shape of a row id. The model writes the ids of a draft. An id of another shape names no row,
 * and PostgREST refuses a whole `.in()` read that carries one, which would break the drafts list.
 */
const ROW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The draft columns this module reads. */
export interface DraftTargets {
  id: string;
  proposed_actions_json: Array<Record<string, unknown>>;
}

/** A Pool or bout row: its kind through its Phase, and the teams it names. */
interface KindRow {
  id: string;
  phases: { tournaments: { entrant_kind?: unknown } | null } | null;
  pool_members?: Array<{ team_id: string | null }> | null;
  red_team_id?: string | null;
  blue_team_id?: string | null;
}

/** The kinds that put a referee on a Pool or on a bout: the in-app draft, and Claude's (slice S8). */
const REFEREE_KINDS: ReadonlySet<unknown> = new Set(['assign_referee', 'set_pool_crew']);

/**
 * A plan of auto-assign names no id: each of its Pools, rounds and bouts says whether it holds such a team,
 * as the referee board answered when the plan was made (`auto-assign-draft.ts`).
 */
const isUncheckedPlan = ({ kind, units }: Record<string, unknown>): boolean =>
  kind === 'auto_assign_referees' &&
  Array.isArray(units) &&
  units.some((unit: { uncheckedFighters?: unknown } | null) => unit?.uncheckedFighters === true);

/** The Pool and bout ids the referee actions of `actions` name. */
function targetsOf(actions: ReadonlyArray<Record<string, unknown>>, key: 'poolId' | 'matchId') {
  return actions
    .filter((action) => REFEREE_KINDS.has(action['kind']))
    .map((action) => action[key])
    .filter((id): id is string => typeof id === 'string' && ROW_ID.test(id));
}

const KIND_READ = 'phases!inner(tournaments!inner(event_id, entrant_kind))';
const SELECT_OF = {
  pools: `id, pool_members(team_id), ${KIND_READ}`,
  matches: `id, red_team_id, blue_team_id, ${KIND_READ}`,
} as const;

/** The team ids a row names: the teams on a Pool's seats, or on a bout's two sides. */
function teamIdsOfRow(row: KindRow): string[] {
  const ids = [
    ...(row.pool_members ?? []).map((member) => member.team_id),
    row.red_team_id,
    row.blue_team_id,
  ];
  return ids.filter((id): id is string => typeof id === 'string');
}

/**
 * The rows among `ids` that belong to a team Tournament of `eventId`, each with the teams it
 * names. The model writes the ids and the client is the service role, so the read is scoped to the
 * Event: an id of another Event's Pool or bout finds no row and gives no flag.
 */
async function teamRows(
  db: SupabaseClient,
  table: 'pools' | 'matches',
  eventId: string,
  ids: string[],
): Promise<Map<string, string[]>> {
  const team = new Map<string, string[]>();
  for (const chunk of inListChunks([...new Set(ids)])) {
    const { data, error } = await db
      .from(table)
      .select(SELECT_OF[table])
      .eq('phases.tournaments.event_id', eventId)
      .in('id', chunk);
    if (error) throw databaseFailed(`the read of ${table}`, error);
    for (const row of (data ?? []) as unknown as KindRow[]) {
      if (storedKind(row.phases?.tournaments?.entrant_kind) === 'team') {
        team.set(row.id, teamIdsOfRow(row));
      }
    }
  }
  return team;
}

/**
 * The teams among `teamIds` that rule 8 cannot check (`uncheckedTeamIdsOf`: a team the read did
 * not return is one). A roster read that fails marks every team unchecked: the notice must never go
 * quiet because MyClash could not look.
 */
async function uncheckedAmong(db: SupabaseClient, teamIds: string[]): Promise<Set<string>> {
  if (teamIds.length === 0) return new Set();
  try {
    return uncheckedTeamIdsOf(teamIds, await teamRostersOf(db, { teamIds }));
  } catch (error) {
    if (!(error instanceof PageReadFailed)) throw error;
    logger.warn(`The rosters of the drafts' teams were not read: ${error.message}`);
    return new Set(teamIds);
  }
}

/**
 * The ids of the drafts in `drafts` that assign a referee to a Pool with an unchecked team seat,
 * or to a bout with an unchecked team side, in `eventId`, the Event the drafts are read under; and of
 * those that hold a plan of auto-assign with such a team in it.
 */
export async function draftsOfTeamFighters(
  db: SupabaseClient,
  eventId: string,
  drafts: ReadonlyArray<DraftTargets>,
): Promise<Set<string>> {
  const actionsOf = (draft: DraftTargets) => draft.proposed_actions_json ?? [];
  const [pools, matches] = await Promise.all([
    teamRows(
      db,
      'pools',
      eventId,
      drafts.flatMap((draft) => targetsOf(actionsOf(draft), 'poolId')),
    ),
    teamRows(
      db,
      'matches',
      eventId,
      drafts.flatMap((draft) => targetsOf(actionsOf(draft), 'matchId')),
    ),
  ]);
  const unchecked = await uncheckedAmong(db, [
    ...new Set([...pools.values(), ...matches.values()].flat()),
  ]);
  const isUnchecked = (rows: Map<string, string[]>, id: string) =>
    (rows.get(id) ?? []).some((teamId) => unchecked.has(teamId));
  return new Set(
    drafts
      .filter(
        (draft) =>
          actionsOf(draft).some(isUncheckedPlan) ||
          targetsOf(actionsOf(draft), 'poolId').some((id) => isUnchecked(pools, id)) ||
          targetsOf(actionsOf(draft), 'matchId').some((id) => isUnchecked(matches, id)),
      )
      .map((draft) => draft.id),
  );
}
