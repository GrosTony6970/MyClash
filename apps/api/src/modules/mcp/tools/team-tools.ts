import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { registerTeamDeleteDraft } from './team-delete-draft';
import { registerTeamDrawDraft } from './team-draw-draft';
import { registerTeamOutDrafts } from './team-out-drafts';
import { registerTeamRatingsDraft } from './team-ratings-draft';
import { registerTeamsDraft } from './teams-draft';
import { registerTournamentTeams } from './tournament-teams';

/** The tools of the teams of a team Tournament (slice S9): the read, then the drafts. */
export function registerTeamTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  registerTournamentTeams(server, caller, deps);
  registerTeamsDraft(server, caller, deps);
  registerTeamDeleteDraft(server, caller, deps);
  registerTeamDrawDraft(server, caller, deps);
  registerTeamOutDrafts(server, caller, deps);
  registerTeamRatingsDraft(server, caller, deps);
}
