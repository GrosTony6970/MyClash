/**
 * team-out-drafts.ts — `draft_team_out` and `draft_team_back`, Claude's drafts that take one team out of its
 * Tournament and bring it back (slice S9; rulings 1076, 1080.11). Withdrawn or disqualified is the organiser's
 * word: when she did not say it, the tool asks, and never picks.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TEAM_OUT_STATUSES, type TeamOutStatus } from '@myclash/types/team-out';
import { z } from 'zod';
import { setTeamOutAction } from '../../organizer-ai-assistant/team-out-action';
import { shownName } from '../../persons/person-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { DRAFT_ANNOTATIONS, saveDraft, TOURNAMENT_DRAFT_END, type DraftAnswer } from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { oneTeam, teamName, type OneTeamArgs } from './team-gate';

export interface DraftTeamOutArgs extends OneTeamArgs {
  status?: TeamOutStatus | undefined;
}

export async function draftTeamOut(
  args: DraftTeamOutArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const asked = await oneTeam(args, caller, deps);
  if (isRefusal(asked)) return asked;
  const { gate, ground, team } = asked;
  if (args.status === undefined && team.outStatus === null) {
    const name = shownName(team.name) ?? 'the team';
    return {
      refusal:
        `Is ${name} withdrawn or disqualified? Ask the person, then call again with \`status\`. A team is ` +
        'shown with that word: never choose it for them.',
    };
  }
  const by = { owners: deps, actorUserId: caller.userId };
  // A team that is out is told so, whatever the word.
  const status = args.status ?? team.outStatus;
  const built = await setTeamOutAction(by, ground, team.id, status);
  return isRefusal(built) ? built : saveDraft(gate, [built.action], caller, deps);
}

export async function draftTeamBack(
  args: OneTeamArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const asked = await oneTeam(args, caller, deps);
  if (isRefusal(asked)) return asked;
  const { gate, ground, team } = asked;
  const by = { owners: deps, actorUserId: caller.userId };
  const built = await setTeamOutAction(by, ground, team.id, null);
  return isRefusal(built) ? built : saveDraft(gate, [built.action], caller, deps);
}

/** What the last forfeit ends, and how a team is named: both tools say it. */
const BOTH =
  ' `ends`, only when it is not null: after the last of these forfeits the Pools are over (`pools`), or that ' +
  'pool round is (`round`), or the Pools the bracket waits for are, and MyClash then fills the bracket (`bracket`), or the ' +
  'Tournament is completed (`tournament`: its teams then change no more). `fillsAgain` true: that bracket ' +
  'holds teams already and is filled AGAIN, so a team can take a seat in it and another lose its own: say ' +
  'it. The duties of the referees stay as they are, except that whoever comes into a Match of a bracket so ' +
  'filled loses any duty they have at that time. ' +
  '`event` and `tournament` are web addresses (event_info), `team` its whole name (tournament_teams). One ' +
  'team per draft: draft the next one after their yes.';

const OUT_DESCRIPTION =
  'Draft taking one team out of a team Tournament, as withdrawn or disqualified: nothing changes before ' +
  'the person says yes. Tell them the team, that word as it is, and what it forfeits, then ask: on yes ' +
  'call apply_draft with the `confirmation`, on no reject_draft, never without their answer. `status` is ' +
  'their word: when they did not say it, leave it out and ask; never pick it, as the team is shown with it. ' +
  '`out.forfeits`: its Pool Matches not fought yet, in every round drawn so far, forfeited at once under ' +
  "the Tournament's forfeit rule. `out.bracketLeft`: its bracket Matches that are not over; they stay, for " +
  'the person to forfeit on the bracket page. The team stays listed, and frees its place.' +
  BOTH;

const BACK_DESCRIPTION =
  'Draft bringing back a team that is out of its Tournament: nothing changes before the person says yes. ' +
  'Tell them the team and what comes back, then ask: on yes call apply_draft with the `confirmation`, on ' +
  'no reject_draft, never without their answer. In `back`: `broughtBack`, the forfeits taken back; ' +
  '`forfeitedAgain`, the Matches forfeited again at once, because their other team is out too; ' +
  '`putNothingBack`, the forfeits whose Match stays as it is: it runs, was fought again, or a reserve has ' +
  'the place. Say each that is not 0. `bracketStays`, only when it is not null: the bracket is filled and ' +
  'stays so; the team still has its seat in it (`withTeam`), or is not put in it (`withoutTeam`). ' +
  '`place`: the teams in once it is back, and the maximum (null: none); it is refused when there is no place.' +
  BOTH;

export function registerTeamOutDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  const team = { event: slug, tournament: slug, team: teamName };
  server.registerTool(
    'draft_team_out',
    {
      description: OUT_DESCRIPTION + TOURNAMENT_DRAFT_END,
      inputSchema: { ...team, status: z.enum(TEAM_OUT_STATUSES).optional() },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_team_out', () => draftTeamOut(input, caller, deps)),
  );
  server.registerTool(
    'draft_team_back',
    {
      description: BACK_DESCRIPTION + TOURNAMENT_DRAFT_END,
      inputSchema: team,
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_team_back', () => draftTeamBack(input, caller, deps)),
  );
}
