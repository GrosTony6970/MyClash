import { BadRequestException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { shownFindingOf, teamRulesOf, type TeamComposition } from '@myclash/types/team-rules';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { entrantKindMismatch } from '../../common/entrant-kind-refusal';
import { storedKind } from '../events/tournament-kind';
import { acceptanceRowsOf } from './composition/accept';
import { compositionFor, judgementsOf } from './composition/composition-read';
import { createSizeBreaks } from './composition/create-check';
import {
  judgeMembers,
  type AcceptanceSent,
  type MembersCheckDeps,
} from './composition/members-check';
import { namesOnEvent, type TournamentRow } from './composition/members-reads';
import { runningTeamBouts } from './team-bout-running';
import { memberRefusal, teamBoutRunningRefusal } from './team-member-refusals';
import { teamSizeLocked, tournamentGone } from './team-refusals';
import { teamRostersOf, type TeamRoster } from './team-roster-read';
import {
  assertAsRead,
  assertNamesFree,
  assertOnePlaceEach,
  assertRosterHolds,
  isOverCap,
  peopleOf,
  storedTeamsOf,
  withRoster,
  type ListedRoster,
  type ListedTeam,
} from './team-rosters.list-checks';
import {
  coded,
  listRefusal,
  teamsCompositionRefusal,
  type BrokenTeam,
} from './team-rosters.refusals';
import type { CheckedTeam, TeamToSave, TeamsCheck } from './team-rosters.types';
import { isTeamSizeLocked } from './team-size-lock';

/**
 * The check of several teams before they are saved (ruling 1080.2, the plan's Task 5b): it reads and
 * judges, and writes nothing. Which check belongs to which part of a team:
 *
 * - its name, colour and seed: the name only, when it changes, on the final names of the list. A team that
 *   fights, or that breaks a rule nobody accepted, still takes a new name or seed, as on the Teams tab.
 * - its size and members: the roster is the one read; no Match of the team runs; the size lock; each person
 *   once in the list, on no team outside it, still on this Event; the Team rules.
 * - `accept` alone: what "Accept as it is" asks (`acceptanceRowsOf`), so no Match is read.
 * - a new team: its name; the cap; a size, against a `size` rule; with people, the members' checks too.
 *
 * THE RACES, named: a Match that starts, or a rule saved, between the check and the write, as in
 * `replaceMembers`. What else changes meanwhile the function refuses (0346): it compares each roster and
 * counts the cap again under its locks.
 */

const TOURNAMENT_SELECT =
  'event_id, entrant_kind, max_participants, team_default_size, weapon, team_rules, ruleset_config';

interface ListTournament extends TournamentRow {
  entrant_kind: unknown;
  max_participants: number | null;
  team_default_size: number | null;
}

async function listTournamentOf(db: SupabaseClient, id: string): Promise<ListTournament> {
  const { data, error } = await db
    .from('tournaments')
    .select(TOURNAMENT_SELECT)
    .eq('id', id)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) throw tournamentGone();
  const tournament = data as ListTournament;
  if (storedKind(tournament.entrant_kind) !== 'team') throw entrantKindMismatch();
  return tournament;
}

/** A new team's size: its own or the Tournament's. */
function sizeOfNew(sent: { name: string; size?: number }, tournament: ListTournament): number {
  const size = sent.size ?? tournament.team_default_size;
  if (size == null) {
    throw new BadRequestException({
      code: 'team_size_required',
      message: 'This Tournament has no default team size: give the team a size.',
      params: { team: sent.name },
    });
  }
  return size;
}

function assertUnderCap(
  teams: readonly TeamToSave[],
  rosters: readonly TeamRoster[],
  cap: number | null,
): void {
  const added = teams.filter((team) => team.teamId === null).length;
  if (added === 0 || cap === null) return;
  const inCount = rosters.filter((roster) => roster.outStatus === null).length;
  if (isOverCap(inCount, added, cap)) throw listRefusal('teams_full', { inCount, added, cap });
}

/** No Match of a team whose roster is saved runs, and a size that changes is not locked. */
async function assertNotFighting(
  db: SupabaseClient,
  saved: readonly ListedRoster[],
): Promise<void> {
  const stored = saved.flatMap((team) => (team.stored ? [{ ...team, stored: team.stored }] : []));
  const bouts = await runningTeamBouts(
    db,
    stored.map((team) => team.stored.teamId),
  );
  for (const { stored: team, size, called } of stored) {
    const { teamId } = team;
    if (bouts.some((bout) => bout.red_team_id === teamId || bout.blue_team_id === teamId)) {
      throw coded(teamBoutRunningRefusal(), called);
    }
    if (size !== team.size && (await isTeamSizeLocked(db, teamId))) {
      throw coded(teamSizeLocked(), called);
    }
  }
}

/** "Accept as it is" on a stored team: the rows to write, none for what is accepted already. */
async function acceptedAlone(
  db: SupabaseClient,
  { sent, stored, called }: ListedTeam,
  userId: string,
): Promise<AcceptanceSent[]> {
  if (!sent.accept?.length || !stored || sent.teamId === null) return [];
  if (!sent.expected) throw coded(memberRefusal('team_changed', {}), called);
  const { teamId } = stored;
  try {
    return acceptanceRowsOf(
      compositionFor(await judgementsOf(db, [stored]), teamId),
      stored,
      { findings: sent.accept, expected: sent.expected },
      { teamId, userId, at: '' },
    ).map(({ kind, status, roster_key, rule_key, accepted_by_user_id }) => ({
      kind,
      status,
      roster_key,
      rule_key,
      accepted_by_user_id,
    }));
  } catch (error) {
    throw coded(error, called);
  }
}

/** Who has no known gender is named to nobody (ruling 1080.7): a finding on it keeps its count only. */
const withoutContactPeople = (composition: TeamComposition | null) =>
  composition && {
    ...composition,
    findings: composition.findings.map((found) => ({ ...found, ...shownFindingOf(found) })),
  };

/** A new team with nobody on it: no roster, or one that names nobody. */
const isNobodyOn = ({ sent, stored }: ListedTeam) =>
  stored === null && (!sent.roster || peopleOf(sent.roster).length === 0);

/**
 * The acceptances sent alone, asked once no team of the list breaks a rule. One on a new team with nobody
 * on it is refused, never dropped, unless the judge took it: a team of 2 seats can break a rule that asks
 * for 3 people before anybody sits.
 */
async function withAcceptancesAlone(
  db: SupabaseClient,
  listed: readonly ListedTeam[],
  checked: readonly CheckedTeam[],
  userId: string,
): Promise<CheckedTeam[]> {
  const all: CheckedTeam[] = [];
  for (const [at, team] of listed.entries()) {
    const own = checked[at]!;
    if (team.sent.accept?.length && isNobodyOn(team) && own.accepts.length === 0) {
      throw listRefusal('team_accept_nobody', { team: team.called });
    }
    const { roster } = team.sent;
    all.push(roster ? own : { ...own, accepts: await acceptedAlone(db, team, userId) });
  }
  return all;
}

/**
 * Every team of the list, judged. The teams that break a rule nobody accepts are refused together, each
 * with its findings, before any acceptance sent alone is asked: a new team with no roster is judged for
 * its size alone, as a create.
 */
async function judged(
  deps: MembersCheckDeps,
  tournament: ListTournament,
  listed: readonly ListedTeam[],
  userId: string,
): Promise<CheckedTeam[]> {
  const breaking: BrokenTeam[] = [];
  const checked: CheckedTeam[] = [];
  for (const [at, team] of listed.entries()) {
    const { sent, stored, name, called, size } = team;
    const base = { teamId: sent.teamId, name, called, size };
    if (!sent.roster) {
      const findings = stored ? [] : createSizeBreaks(tournament.team_rules, size);
      if (findings.length > 0) breaking.push({ at, team: called, findings });
      checked.push({ ...base, composition: null, ratingsNotRead: false, ratings: [], accepts: [] });
      continue;
    }
    const { seats, reserves } = sent.roster;
    const save = await judgeMembers(deps, tournament, {
      team: stored ? { id: stored.teamId, size: stored.size } : { id: null, size: null },
      dto: { size, seats, reserves, accept: sent.accept },
      userId,
    });
    if (save.breaking.length > 0) {
      breaking.push({ at, team: called, findings: save.breaking });
    }
    const { ratingsNotRead, ratings, accepts } = save;
    const composition = withoutContactPeople(save.composition);
    checked.push({ ...base, composition, ratingsNotRead, ratings, accepts });
  }
  if (breaking.length > 0) throw teamsCompositionRefusal(breaking);
  return withAcceptancesAlone(deps.db, listed, checked, userId);
}

export async function checkTeams(
  deps: MembersCheckDeps,
  tournamentId: string,
  teams: readonly TeamToSave[],
  userId: string,
): Promise<TeamsCheck> {
  const tournament = await listTournamentOf(deps.db, tournamentId);
  const rosters = await pagedReadOrFault('a paged read of the team rosters', () =>
    teamRostersOf(deps.db, { tournamentIds: [tournamentId] }),
  );
  const storedTeams = storedTeamsOf(teams, rosters);
  assertUnderCap(teams, rosters, tournament.max_participants);
  const listed = teams.map((sent, at): ListedTeam => {
    const stored = storedTeams[at]!;
    if (sent.teamId === null) {
      const { name } = sent;
      return { sent, stored: null, name, called: name, size: sizeOfNew(sent, tournament) };
    }
    return {
      sent,
      stored,
      name: sent.name ?? stored!.name,
      called: stored!.name,
      size: sent.roster?.size ?? stored!.size,
    };
  });
  assertNamesFree(listed, rosters);
  const saved = withRoster(listed);
  saved.forEach(assertAsRead);
  saved.forEach(assertRosterHolds);
  const people = saved.flatMap((team) => peopleOf(team.roster));
  const names = await namesOnEvent(deps.db, tournament.event_id, people);
  assertOnePlaceEach(saved, rosters, (personId) => names.get(personId));
  for (const { roster, called } of saved) {
    if (peopleOf(roster).some((personId) => !names.has(personId))) {
      throw coded(memberRefusal('team_member_gone', {}), called);
    }
  }
  await assertNotFighting(deps.db, saved);
  return {
    teams: await judged(deps, tournament, listed, userId),
    rulesUnreadable: teamRulesOf(tournament.team_rules) === null,
    slugs: rosters.map((roster) => roster.slug),
  };
}
