/**
 * team-gate.ts — what every draft tool of the teams asks first (slice S9, ruling 1080): the Tournament, one
 * of teams and not over, and a team by its name, compared whole after `fold` (ruling 1080.9).
 */
import type { TeamWire } from '@myclash/types/team-view';
import { z } from 'zod';
import { fold } from '../../../common/fold';
import { isOver } from '../../../common/live-status';
import { readTournamentToEnter } from '../../organizer-ai-assistant/registrations-add-action';
import { TEAMS_OVER } from '../../organizer-ai-assistant/team-kinds';
import { readTeamsGround, type TeamsGround } from '../../organizer-ai-assistant/teams-save-ground';
import { shownName } from '../../persons/person-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { draftGate, type DraftGate } from './draft-gate';
import { isRefusal, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn, type McpEvent } from './readable-event';

/** A team's name as a tool takes it: our own checks word what is wrong with it. */
export const teamName = z.string().trim().min(1).max(120);

/** What a draft tool of one team is given. */
export interface OneTeamArgs {
  event: string;
  tournament: string;
  team: string;
}

/** The team Tournament the teams are of, or why they are not changed from here. */
export async function teamTournament(
  event: McpEvent,
  tournamentSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<TeamsGround | McpRefusal> {
  const found = await readableTournamentIn(event, tournamentSlug, caller, deps);
  if (isRefusal(found)) return found;
  const db = deps.supabase.service;
  const now = await readTournamentToEnter(db, event.id, found.tournamentId);
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!now) return noTournamentRefusal(tournamentSlug, event);
  if (now.entrantKind !== 'team') {
    return {
      refusal:
        `${shownName(now.name) ?? 'This Tournament'} takes Fighters one by one, so it has no teams: ` +
        'draft_registrations registers people in it.',
    };
  }
  if (isOver(now.status)) return { refusal: TEAMS_OVER.message };
  const ground = await readTeamsGround(db, deps, event.id, now.id);
  return ground ?? noTournamentRefusal(tournamentSlug, event);
}

/** The one team of that name, or what is wrong: `several` have it, or none, with the teams there are. */
export function teamByName(
  { teams, tournament }: TeamsGround,
  asked: string,
): { team: TeamWire } | { several: boolean; words: string } {
  const name = asked.trim();
  const [team, ...others] = teams.filter((one) => fold(one.name.trim()) === fold(name));
  if (team && others.length === 0) return { team };
  const shown = shownName(name) ?? 'the name you gave';
  if (team) {
    const words = `Several teams have the name ${shown}: change them on the Teams page of MyClash.`;
    return { several: true, words };
  }
  const names = teams.map((one) => shownName(one.name)).filter((one) => one !== null);
  const there =
    names.length === 0
      ? `${shownName(tournament.name) ?? 'This Tournament'} has no team yet.`
      : `Its teams: ${names.join(', ')}.`;
  return { several: false, words: `No team ${shown} here. ${there}` };
}

/** The draft gate, then the Tournament, then the one team that a draft is of. */
export async function oneTeam(
  args: OneTeamArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<{ gate: DraftGate; ground: TeamsGround; team: TeamWire } | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const ground = await teamTournament(gate.event, args.tournament, caller, deps);
  if (isRefusal(ground)) return ground;
  const found = teamByName(ground, args.team);
  return 'team' in found ? { gate, ground, team: found.team } : { refusal: found.words };
}
