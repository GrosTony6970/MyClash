/**
 * team-out-action.ts — `set_team_out`, Claude's draft that takes one team out of its Tournament, as withdrawn
 * or disqualified, or brings it back (slice S9; rulings 1076, 1080.11; the owner is `TeamStatusService`).
 * Marie says "Lyon B is going home". The draft holds the word, how many Pool Matches it forfeits, how many of
 * the bracket stay hers to forfeit, and what the last forfeit ends; for a return, how many forfeits are taken
 * back, how many of those Matches are forfeited again at once, and how many put nothing back.
 *
 * The owner is its own pre-check (`checkOut`, `checkBack`). Apply asks it again and compares the counts too:
 * 4 Matches forfeited in the words and 5 at the yes is another change.
 *
 * The press writes the status first, then its Matches follow, one by one. Cut short in between, the team is
 * out (or in) and some of its Matches are not: no second press repairs that, the opposite one and then the
 * same does. So a failure after the status is written says that repair (`STOPPED`), and one before it that
 * nothing was saved.
 */
import { ConflictException, type HttpException } from '@nestjs/common';
import type { ReadableDraftAction } from '@myclash/types';
import { TEAM_OUT_STATUSES, type TeamOutStatus } from '@myclash/types/team-out';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { refusalCodeOf } from '../../common/refusal-code';
import { EVENT_RESULTS_FROZEN } from '../matches/event-results-frozen';
import { FORFEIT_RULES_INVALID } from '../penalties/forfeit-rules-in-force';
import { shownName } from '../persons/person-by-name';
import { readTeamOut } from '../teams/team-out';
import { ownerRefusal, shapeFaults } from './pool-round-action';
import type { RowKind, RowOwners } from './row-actions';
import { teamsGroundMisfit, teamsWritten } from './team-kinds';
import type { TeamsGround } from './teams-save-ground';
import { TEAMS_MOVED } from './teams-save-words';

type Action = Record<string, unknown>;

const count = z.number().int().min(0);
const status = z.enum(TEAM_OUT_STATUSES).nullable();
const OUT = z.strictObject({
  kind: z.literal('set_team_out'),
  tournamentId: z.string(),
  name: z.string().min(1),
  teamId: z.string(),
  team: z.string().min(1),
  /** Its status now, and after the yes; null: in. */
  from: status,
  to: status,
  /** Taken out: the Pool Matches it forfeits, and the Matches of the bracket that stay. */
  out: z.strictObject({ forfeits: count, bracketLeft: count }).nullable(),
  back: z
    .strictObject({
      broughtBack: count,
      putNothingBack: count,
      forfeitedAgain: count,
      bracketStays: z.enum(['withTeam', 'withoutTeam']).nullable(),
      /** The teams in once it is back, under the maximum; null: no maximum. */
      place: z.strictObject({ teamsIn: count, cap: count }).nullable(),
    })
    .nullable(),
  /** What the last forfeit ends. */
  ends: z.enum(['pools', 'round', 'bracket', 'tournament']).nullable(),
  /** The bracket holds teams already, and that forfeit fills it again. */
  fillsAgain: z.boolean(),
});
type OutDraft = z.infer<typeof OUT>;

/** The two halves of the kind are never mixed. Nothing stored is quoted. */
function outFaults(action: Action): string[] {
  const shape = shapeFaults(OUT, action, 'A team status draft');
  if (shape.length > 0) return shape;
  const { from, to, out, back } = action as OutDraft;
  const isOut = from === null && to !== null && out !== null && back === null;
  const isBack = from !== null && to === null && out === null && back !== null;
  return isOut || isBack ? [] : ['A team is taken out, or brought back, and never both'];
}

/** Why the team is not taken out or brought back, by the owner's code. */
const SAID: Readonly<
  Record<string, (team: string, from: TeamOutStatus | null, body: Action) => string>
> = {
  team_withdraw_bout_running: (team) =>
    `A Match of ${team} is running: end it or forfeit it first, then ask again.`,
  team_out_switch: (team, from) =>
    `${team} is out as ${String(from)}. To give it the other word, bring it back first (draft_team_back) ` +
    'and, after that yes, take it out again.',
  team_back_full: (team, _, { teamCount, maxParticipants }) =>
    `There is no place for ${team}: this Tournament takes at most ${String(maxParticipants)} teams and has ` +
    `${String(teamCount)} in. Raise its maximum first (draft_tournament_settings), or take another team out.`,
  [FORFEIT_RULES_INVALID]: () =>
    'The forfeit rules of this Tournament cannot be read, so no team is taken out or brought back: fix its ' +
    'penalty ruleset in MyClash first.',
  [EVENT_RESULTS_FROZEN]: () => 'This Event is over, so its results change no more.',
  team_status_changed: () => TEAMS_MOVED,
  team_not_found: () => TEAMS_MOVED,
};

/** The `set_team_out` action of a team as it is now, or why there is none. `to` null: bring it back. */
export async function setTeamOutAction(
  { owners, actorUserId }: { owners: Pick<RowOwners, 'teamStatus'>; actorUserId: string },
  ground: TeamsGround,
  teamId: string,
  to: TeamOutStatus | null,
): Promise<{ action: Action } | { refusal: string }> {
  const { id, name, cap } = ground.tournament;
  const team = ground.teams.find((one) => one.id === teamId);
  if (!team) return { refusal: TEAMS_MOVED };
  const { outStatus: from } = team;
  const called = shownName(team.name) ?? 'This team';
  if (from === to) {
    return { refusal: to === null ? `${called} is not out.` : `${called} is out already: ${to}.` };
  }
  const about = { kind: 'set_team_out', tournamentId: id, name, teamId, team: team.name, from, to };
  try {
    if (to !== null) {
      const asked = { outStatus: to, expected: from };
      const { forfeits, bracketLeft, ends, fillsAgain } = await owners.teamStatus.checkOut(
        id,
        teamId,
        asked,
        actorUserId,
      );
      const out = { forfeits, bracketLeft };
      return { action: { ...about, out, back: null, ends, fillsAgain } };
    }
    const {
      name: _,
      ends,
      fillsAgain,
      ...counts
    } = await owners.teamStatus.checkBack(...([id, teamId, from!, actorUserId] as const));
    const teamsIn = ground.teams.filter(({ outStatus }) => outStatus === null).length + 1;
    const place = cap === null ? null : { teamsIn, cap };
    return { action: { ...about, out: null, back: { ...counts, place }, ends, fillsAgain } };
  } catch (error) {
    const code = ownerRefusal(error)?.code ?? '';
    if (!Object.hasOwn(SAID, code)) throw error;
    const body = (error as HttpException).getResponse() as Action;
    return { refusal: SAID[code]!(called, from, body) };
  }
}

/** The status is written and its Matches did not all follow: the repair, which names no team. */
export const STOPPED = {
  out: {
    code: 'team_out_stopped',
    message:
      'The team is out, but MyClash stopped before all its Matches were forfeited. Bring it back, then take ' +
      'it out again: that forfeits the rest. When the Tournament is full, raise its maximum first.',
  },
  back: {
    code: 'team_back_stopped',
    message:
      'The team is back in, but MyClash stopped before all its Matches came back. Take it out, then bring ' +
      'it back again: that puts the rest back.',
  },
} as const;

async function setOut(
  { teamStatus }: RowOwners,
  actorUserId: string,
  { tournamentId, teamId, from, to }: OutDraft,
  db: SupabaseClient,
): Promise<unknown> {
  try {
    return await teamStatus.setOut(
      tournamentId,
      teamId,
      { outStatus: to, expected: from },
      actorUserId,
    );
  } catch (error) {
    // The owner refuses before its first write, by a code of these; any other failure may come after it.
    if (Object.hasOwn(SAID, refusalCodeOf(error) ?? '')) {
      return teamsWritten(() => Promise.reject(error as Error));
    }
    const now = await readTeamOut(db, tournamentId, teamId).catch(() => null);
    if (now === null || now.outStatus !== to) throw error;
    throw new ConflictException({ ...STOPPED[to === null ? 'back' : 'out'] });
  }
}

export const SET_TEAM_OUT: RowKind = {
  faults: outFaults,
  misfit: (db, eventId, action, owners, actorUserId) => {
    const { teamId, to } = action as OutDraft;
    return teamsGroundMisfit(db, eventId, action, owners, (ground) =>
      setTeamOutAction({ owners, actorUserId }, ground, teamId, to),
    );
  },
  apply: (owners, _eventId, actorUserId, action, db) =>
    setOut(owners, actorUserId, action as OutDraft, db),
};

/** A `set_team_out` action in words, as the draft stored it. */
export function readableTeamOut(action: Action): ReadableDraftAction {
  const { data } = OUT.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  const { name, team, from, to, out, back, ends, fillsAgain } = data;
  return {
    kind: 'set_team_out',
    tournament: shownName(name) ?? undefined,
    team: shownName(team) ?? undefined,
    ...{ from, to },
    ...(out && { out }),
    ...(back && { back }),
    ...{ ends, fillsAgain },
  };
}
