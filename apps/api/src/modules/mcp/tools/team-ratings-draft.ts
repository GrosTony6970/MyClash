/**
 * team-ratings-draft.ts — `draft_team_ratings_refresh`, Claude's draft of "Refresh ratings" on the Teams tab
 * (slice S9, ruling 1080.12): the ratings of everybody on a team, read again before the draw. It says how many
 * people, and never a rating.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { refreshRatingsAction } from '../../organizer-ai-assistant/team-ratings-action';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_END,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { teamTournament } from './team-gate';

export async function draftTeamRatingsRefresh(
  args: { event: string; tournament: string },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const ground = await teamTournament(gate.event, args.tournament, caller, deps);
  if (isRefusal(ground)) return ground;
  const built = await refreshRatingsAction(deps, ground);
  return isRefusal(built) ? built : saveDraft(gate, [built.action], caller, deps);
}

const DESCRIPTION =
  'Draft reading the ratings of the teams of a Tournament again from HEMA Ratings, for its team rules: ' +
  'nothing is read before the person says yes. Tell them how many people (`members`), and that each ' +
  'rating taken when somebody came onto their team is replaced by the one of today, then ask: on yes call ' +
  'apply_draft with the `confirmation`, on no reject_draft, never without their answer. `event` and ' +
  '`tournament` are web addresses (event_info). Refused when no team rule is on ratings, and once the ' +
  'Pools or the bracket are drawn. After the yes, say `report.ratings`: how many were `written`, and the ' +
  'teams in `acceptedMoved`, accepted as they are, whose numbers changed (null: a name MyClash cannot ' +
  'show), to look at again. Another team can break a rule now, one accepted with a rating missing too: ' +
  'tournament_teams says which. The rating of a person is never given.';

export function registerTeamRatingsDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_team_ratings_refresh',
    {
      description: DESCRIPTION + TOURNAMENT_DRAFT_END,
      inputSchema: { event: slug, tournament: slug },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) =>
      answer('draft_team_ratings_refresh', () => draftTeamRatingsRefresh(input, caller, deps)),
  );
}
