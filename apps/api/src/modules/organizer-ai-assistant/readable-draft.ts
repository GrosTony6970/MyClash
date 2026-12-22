import type { ReadableDraftAction, ReadableMissing, ReadableName } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readInstant } from '../../common/read-instant';
import { isUuidShape } from '../../common/uuid-shape';
import { readableAutoAssign } from './auto-assign-draft';
import { readableEventSettings, readableEventStatus } from './event-actions';
import { readableCreateLices, readableRenameLice } from './lice-actions';
import { readableDeleteLice } from './lice-delete-action';
import { readableAddPeople } from './people-add-action';
import { readableCrew } from './pool-crew-draft';
import { readableDrawRound } from './pool-round-draw-action';
import { readablePrepareRound } from './pool-round-prepare-action';
import { isAction, readNames, type DraftTournament, type Names } from './readable-draft-reads';
import { readableLock, readableUnlock } from './referee-lock-draft';
import { readableRoster } from './referee-roster-draft';
import { readableRegister } from './registrations-add-action';
import { readableUnregister } from './registrations-remove-action';
import { readableTeamDelete } from './team-delete-action';
import { readableTeamDraw } from './team-draw-draft';
import { readableTeamOut } from './team-out-action';
import { readableRatingsRefresh } from './team-ratings-action';
import { readableTeams } from './teams-save-draft';
import type { DraftSource } from './tournament-create-action';
import {
  readableCreateTournament,
  readableDeleteTournament,
  readableUpdateTournament,
} from './tournament-namers';
import { readableTournamentStatus } from './tournament-status-action';
import { readableLinkVenue } from './venue-link-action';
import { text } from '../../common/plain-text';

/**
 * readable-draft.ts — a draft's actions by name (MCP slice 4b, call U). Marie opens a draft and
 * reads "LSW-P2-M04 on Piste 2 at 14:30", never `"matchId": "3f2a…"`. The names come from one
 * read per kind of id (`readable-draft-reads.ts`); an id the Event does not have reads as `missing`.
 */

type Action = Record<string, unknown>;

const MISSING: ReadableMissing = { missing: true };

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const flag = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/** A team spread the Pools page offers; any other value reads as none. */
const teamSpreadOf = (value: unknown): 'seed' | 'random' | 'rating' | undefined =>
  value === 'seed' || value === 'random' || value === 'rating' ? value : undefined;

/** The name `id` resolves to in `names`, or missing. A uuid matches whatever its case. */
function named<T>(names: Map<string, T>, id: unknown): T | ReadableMissing {
  const key = isUuidShape(id) ? id.toLowerCase() : text(id);
  const found = key === undefined ? undefined : names.get(key);
  return found === undefined ? MISSING : found;
}

const nameOf = (names: Map<string, string>, id: unknown): ReadableName => {
  const found = named(names, id);
  return typeof found === 'string' ? { name: found } : found;
};

/** The start as the placement door reads it (`readInstant`), as ISO; null when it cannot. */
function instant(value: unknown): string | null {
  const parsed = readInstant(value);
  return parsed === null ? null : new Date(parsed).toISOString();
}

/** The name of an optional id: absent when the action holds none, else the name or missing. */
function namedIfGiven<T>(names: Map<string, T>, id: unknown): T | ReadableMissing | undefined {
  return id === undefined || id === null ? undefined : named(names, id);
}

/** One namer per action kind the drafts carry; `source` is who proposed the draft. */
const NAMERS: Record<string, (a: Action, n: Names, source: DraftSource) => ReadableDraftAction> = {
  create_tournament: (a, _n, source) => readableCreateTournament(a, source),
  generate_pools: (a, n) => ({
    kind: 'generate_pools',
    tournament: nameOf(n.tournaments, a['tournamentId']),
    poolCount: count(a['poolCount']),
    targetSize: count(a['targetSize']),
    schoolSeparation: flag(a['enforceSchoolSeparation']),
    skillBalance: flag(a['enforceSkillBalance']),
    seed: count(a['seed']),
    teamSpread: teamSpreadOf(a['teamSpread']),
    force: flag(a['force']),
  }),
  generate_bracket: (a, n) => ({
    kind: 'generate_bracket',
    tournament: nameOf(n.tournaments, a['tournamentId']),
    phaseType:
      a['phaseType'] === 'single_elim' || a['phaseType'] === 'double_elim'
        ? a['phaseType']
        : undefined,
    qualifyCount: count(a['qualifyCount']),
    bracketSize: count(a['bracketSize']),
    poolPhase: namedIfGiven(n.phases, a['poolPhaseId']),
    force: flag(a['force']),
  }),
  schedule_match: (a, n) => ({
    kind: 'schedule_match',
    match: named(n.matches, a['matchId']),
    piste: nameOf(n.lices, a['liceId']),
    startsAt: instant(a['scheduledAt']),
    timezone: n.zone,
  }),
  assign_referee: (a, n) => ({
    kind: 'assign_referee',
    referee: nameOf(n.referees, a['userId']),
    role: nameOf(n.skills, a['role']),
    pool: namedIfGiven(n.pools, a['poolId']),
    match: namedIfGiven(n.matches, a['matchId']),
  }),
  // Claude's own kinds (slice S3) hold no id: their stored values are their words.
  update_event: readableEventSettings,
  set_event_status: readableEventStatus,
  // Claude's piste kinds (slice S4): the names each action stored are its words.
  create_lices: readableCreateLices,
  rename_lice: readableRenameLice,
  delete_lice: readableDeleteLice,
  link_venue: readableLinkVenue,
  // Claude's Tournament kinds (slice S5): the name each action stored is its words.
  set_tournament_status: readableTournamentStatus,
  update_tournament: readableUpdateTournament,
  delete_tournament: readableDeleteTournament,
  // Claude's people kinds (slice S6): the names the action stored, never an address.
  add_people: readableAddPeople,
  register: readableRegister,
  unregister: readableUnregister,
  // Claude's pool round kinds (slice S7): what the owner answered it would do.
  prepare_pool_round: readablePrepareRound,
  draw_pool_round: readableDrawRound,
  // Claude's referee kinds (slice S8): the names the action stored, never a rating.
  update_referees: readableRoster,
  set_pool_crew: readableCrew,
  auto_assign_referees: (a, n) => readableAutoAssign(a, n.zone),
  lock_referee_plan: readableLock,
  unlock_referee_plan: readableUnlock,
  // Claude's drafts of teams (slice S9): the names the action stored, never a rating of a person.
  save_teams: readableTeams,
  delete_team: readableTeamDelete,
  draw_teams: readableTeamDraw,
  set_team_out: readableTeamOut,
  refresh_team_ratings: readableRatingsRefresh,
};

function nameAction(action: unknown, names: Names, source: DraftSource): ReadableDraftAction {
  if (!isAction(action)) return { kind: 'unsupported' };
  const kind = String(action['kind']);
  // An own key only: a stored kind of `constructor` would find Object.prototype's.
  const namer = Object.hasOwn(NAMERS, kind) ? NAMERS[kind] : undefined;
  return namer ? namer(action, names, source) : { kind: 'unsupported' };
}

/** The drafts by name, and the drafts' Tournaments as that read found them. */
export interface ReadableDrafts {
  /** Each draft's actions by name, in the order given. */
  actions: ReadableDraftAction[][];
  /** The Tournaments the drafts' Pools and bracket actions name, at this Event only. */
  tournaments: DraftTournament[];
}

/**
 * Each draft's actions by name, in the order given: `drafts[i]` is the i-th draft's
 * `proposed_actions_json`, and `sources[i]` its `source` (none: not Claude's). One batched read per
 * kind of id across all of them. The Tournament rows of that read come back too: the team rules
 * line reads them, not the table (Call 25).
 */
export async function readableDraftActions(
  db: SupabaseClient,
  eventId: string,
  drafts: readonly unknown[],
  sources: readonly DraftSource[] = [],
): Promise<ReadableDrafts> {
  const lists = drafts.map((actions) => (Array.isArray(actions) ? (actions as unknown[]) : []));
  const { names, tournaments } = await readNames(db, eventId, lists.flat().filter(isAction));
  return {
    actions: lists.map((actions, i) =>
      actions.map((action) => nameAction(action, names, sources[i])),
    ),
    tournaments,
  };
}
