/**
 * help-tools.ts — the help tools (design S2, rulings 1047, 1050): questions about MyClash itself,
 * answered from the rules MyClash checks. Read-only; none takes a person.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { checkFormat, checkFormatInput, myclashFormats } from './format-help';
import { listRulesets } from './list-rulesets';
import { answer, slug } from './mcp-answer';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

export function registerHelpTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'myclash_formats',
    {
      description:
        "What a Tournament's format may hold in MyClash: the six format cards (`team`: a team " +
        'Tournament may run it), the starts and endings, one to three pool rounds, who goes on ' +
        'after a round (`cutKinds`: the best overall, or by place in each Pool), the ways back of ' +
        'a Lower level (`waysBack`), the ranking cards, the Pool sizes (`poolSize.default` is the ' +
        'size Generate pools aims at) and the bracket sizes, with the guide page on formats ' +
        '(`guide`, English and French). Check a format with check_format before proposing it.',
      annotations: READ_ONLY,
    },
    () => answer('myclash_formats', async () => myclashFormats(deps.domain)),
  );
  server.registerTool(
    'check_format',
    {
      description:
        'Whether MyClash can run a Tournament format, by the rules a save of it checks. It ' +
        'checks the format itself: saving it on an existing Tournament can still be refused ' +
        'by what the Tournament already holds (a phase the format would drop, a round already ' +
        'drawn, a ranking card settled, an ended Tournament). ' +
        '`format` is the stored shape: `start`, `poolRounds` (1 to 3), `cuts` (one per round ' +
        'but the last: `goOn` how many go on, null for everyone; `by`; `tiers`: null, or a Lower ' +
        'level of `lower` Fighters with its way `back`), `ranking`, `ending`, `poolSize` and ' +
        "`bracketSize` (null: the page's own). Set `team` for a team Tournament. Answers `runs`, " +
        'the format card it is (`card`, or custom) and each broken rule in words (`issues`).',
      inputSchema: { format: checkFormatInput, team: z.boolean().optional() },
      annotations: READ_ONLY,
    },
    ({ format, team }) => answer('check_format', async () => checkFormat(format, team)),
  );
  server.registerTool(
    'list_rulesets',
    {
      description:
        'The rulesets a Tournament may use, by `code`, `version` and `label`; `custom` marks a ' +
        "club's own. Without `event`: the built-ins. With `event` (an Event slug, from " +
        "my_events): every ruleset a Tournament there may use, the club's own included; for the " +
        "Event's organisation admins. Answers the guide page on rulesets too (`guide`).",
      inputSchema: { event: slug.optional() },
      annotations: READ_ONLY,
    },
    ({ event }) => answer('list_rulesets', () => listRulesets(event, caller, deps)),
  );
}
