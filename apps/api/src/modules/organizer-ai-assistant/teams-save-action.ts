/**
 * teams-save-action.ts — `save_teams`, Claude's draft of the teams of a team Tournament (slice S9; rulings
 * 1076, 1077, 1080). Marie says "move Paul to Paris B and Tom to Lyon A". The draft holds, team by team and
 * by name, who comes, who goes and who moves, then the whole team after it, the rules it does not meet, and
 * what her yes accepts. Its entry is plugged into `ROW_KINDS`.
 *
 * One builder makes the action, for the tool and for Apply (`teamsAction`, ruling 1080.1): it plans each team
 * (`teams-save-plan.ts`), then asks the owner, who judges the rules (`TeamRostersService.check`). Apply builds
 * it again from the same ask and compares the two whole (`sameAction`), so a roster saved by hand, a rule or a
 * rating that moved, a Match that started: the yes refuses as "not as shown".
 *
 * A rule nobody accepts refuses the draft (1080.6): the refusal names it, and who breaks it. `accept` names a
 * kind; the draft stores the finding itself, so the yes accepts what was shown and nothing else.
 *
 * All the teams are written in one transaction, or none. What a refused write answers after the yes names
 * nobody (1080.8): a failed draft keeps that message, and so does the audit log, where an erasure does not
 * look. The names are in its `params`.
 */
import { ConflictException, type HttpException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOver } from '../../common/live-status';
import { refusalCodeOf } from '../../common/refusal-code';
import type { TeamToSave } from '../teams/team-rosters.types';
import { ownerRefusal, sameAction } from './pool-round-action';
import { TOURNAMENT_OVER } from './registrations-add-action';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';
import { draftTeam } from './teams-save-build';
import { teamsFaults, type DraftTeam, type TeamAsk, type TeamsDraft } from './teams-save-draft';
import { readTeamsGround, type TeamsGround } from './teams-save-ground';
import { acceptFaults, judged, standingFaults, type TeamsAsk } from './teams-save-judge';
import { planTeams } from './teams-save-plan';

type Action = Record<string, unknown>;

/**
 * The `save_teams` action of what is asked, on the teams as they are now, or every reason why there is none.
 * `gone`: a team of the list is not there any more. `problems`: what the tool found wrong with the names,
 * said with the rest.
 */
export async function teamsAction(
  ask: TeamsAsk,
  ground: TeamsGround,
  asks: readonly TeamAsk[],
  problems: readonly string[] = [],
): Promise<{ action: Action } | { refusals: string[] } | { gone: true }> {
  const planned = planTeams(ground, asks, problems.length > 0);
  if (!planned) return { gone: true };
  const { plans } = planned;
  const faults = [...problems, ...planned.faults, ...(await standingFaults(ask.db, plans))];
  if (faults.length > 0) return { refusals: faults };
  const result = await judged(ask, ground, plans);
  if ('refusal' in result) return { refusals: [result.refusal] };
  const idle = acceptFaults(plans, result);
  if (idle.length > 0) return { refusals: idle };
  const { id, name } = ground.tournament;
  return {
    action: {
      kind: 'save_teams',
      tournamentId: id,
      name,
      rulesUnreadable: result.check.rulesUnreadable,
      teams: plans.map((plan, at) =>
        draftTeam(ground, plan, result.check.teams[at]!, result.accepts[at]!),
      ),
    },
  };
}

async function teamsMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  owners: RowOwners,
  actorUserId: string,
): Promise<RowMisfit | null> {
  const { tournamentId, teams } = action as TeamsDraft;
  const ground = await readTeamsGround(db, owners, eventId, tournamentId);
  if (!ground) return { changed: true };
  if (isOver(ground.tournament.status)) return { conflict: { ...TOURNAMENT_OVER } };
  const asks = teams.map(({ ask }) => ask);
  const built = await teamsAction({ db, owners, actorUserId }, ground, asks);
  return 'action' in built && sameAction(action, built.action) ? null : { changed: true };
}

/** What a stored team sends to the save: the roster of the words, over the roster they were made from. */
function storedToSave(one: DraftTeam): TeamToSave {
  const { ask, name, newName, color, seed, size, savesRoster, expected } = one;
  const accept = one.rules
    .filter(({ accepted }) => accepted === 'now')
    .map(({ kind, status, numbers, people }) => ({
      kind,
      status,
      numbers,
      personIds: people.map(({ personId }) => personId),
    }));
  const roster = {
    seats: one.seats.flatMap(({ seat, person }) =>
      person ? [{ position: seat, personId: person.personId }] : [],
    ),
    reserves: one.reserves.map(({ personId }) => personId),
    captainPersonId: one.captain?.personId ?? null,
  };
  const parts = {
    ...(color && { color: color.after }),
    ...(seed && { seed: seed.after }),
    ...(accept.length > 0 && { accept }),
  };
  if (ask.teamId === null) {
    return { teamId: null, name, size, ...(savesRoster && { roster }), ...parts };
  }
  return {
    teamId: ask.teamId,
    ...(newName !== undefined && { name: newName }),
    ...(savesRoster && { roster: { ...roster, size } }),
    ...(expected && { expected }),
    ...parts,
  };
}

/** A save refused after the yes: nothing was written, and the message names nobody (ruling 1080.8). */
export const TEAMS_CHANGED_MEANWHILE = {
  code: 'teams_changed_meanwhile',
  message:
    'Something about these teams or their people changed while this draft was applied, so none of it was ' +
    'saved. Read the teams again, then ask for a new draft.',
} as const;

/**
 * Apply's write. The race: a roster, a name, a Match or a rule that moves between Apply's last check and the
 * write. The owner refuses the whole list then, and its refusal, which may name a person, is one of ours.
 */
async function saveTeams(
  { teamRosters }: RowOwners,
  actorUserId: string,
  { tournamentId, teams }: TeamsDraft,
): Promise<unknown> {
  try {
    return await teamRosters.save(tournamentId, teams.map(storedToSave), actorUserId);
  } catch (error) {
    if (!ownerRefusal(error)) throw error;
    const { params } = (error as HttpException).getResponse() as { params?: Action };
    const why = { ...params, reason: refusalCodeOf(error) };
    throw new ConflictException({ ...TEAMS_CHANGED_MEANWHILE, params: why });
  }
}

export const SAVE_TEAMS: RowKind = {
  faults: teamsFaults,
  misfit: teamsMisfit,
  apply: (owners, _eventId, actorUserId, action) =>
    saveTeams(owners, actorUserId, action as TeamsDraft),
};
