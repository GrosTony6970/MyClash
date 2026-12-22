/**
 * team-delete-draft.ts — `draft_team_delete`, Claude's draft that deletes one team (slice S9; rulings 1076,
 * 1080.11). Its words come from the owner of the teams, asked what the delete takes
 * (`team-delete-action.ts`); a team that a Match or the bracket names is refused.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { deleteTeamAction } from '../../organizer-ai-assistant/team-delete-action';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { DRAFT_ANNOTATIONS, saveDraft, TOURNAMENT_DRAFT_END, type DraftAnswer } from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { oneTeam, teamName, type OneTeamArgs } from './team-gate';

export async function draftTeamDelete(
  args: OneTeamArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const asked = await oneTeam(args, caller, deps);
  if (isRefusal(asked)) return asked;
  const { gate, ground, team } = asked;
  const built = await deleteTeamAction(deps, ground, team.id);
  return isRefusal(built) ? built : saveDraft(gate, [built.action], caller, deps);
}

const DESCRIPTION =
  'Draft the delete of one team of a team Tournament: nothing is deleted before the person says yes. Tell ' +
  'them that it cannot be undone, who is on the team (`members`: they stay on the Event, on no team of ' +
  'this Tournament) and any Pool it leaves (`pools`), then ask: on yes call apply_draft with the ' +
  '`confirmation`, on no reject_draft, never without their answer. `event` and `tournament` are web ' +
  'addresses (event_info), and `team` its whole name (tournament_teams). A `club` beside a name: two ' +
  'people share it (null: no club); say it. `out`: it is out of the Tournament. A team that a Match or ' +
  'the bracket names is refused: it is taken out instead (draft_team_out), and stays in the results. One team per draft: ' +
  'draft the next one after their yes.';

export function registerTeamDeleteDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_team_delete',
    {
      description: DESCRIPTION + TOURNAMENT_DRAFT_END,
      inputSchema: { event: slug, tournament: slug, team: teamName },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_team_delete', () => draftTeamDelete(input, caller, deps)),
  );
}
