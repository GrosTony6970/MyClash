/**
 * draft-tournament.ts — `draft_tournament`, Claude's draft of a new Tournament (MCP slice 4b; slice
 * S5, rulings 1049, 1050, 1059.1). Marie tells Claude "add a Longsword Open: Pools of 6, two pool
 * rounds, the top 16 to a bracket, 48 places, 10 on the waiting list, ruleset TF v1". The tool
 * saves ONE draft of every setting she named and answers it in words with a confirmation
 * (`saveDraft`); her "yes" is `apply_draft`, which creates the Tournament as a draft.
 *
 * The order: the draft gate; the format, by the rules a save of it runs (`checkFormat`, with a
 * team's own rule); the slug the Event already has; the weapon in the catalogue; the ruleset and
 * its version as Create Tournament checks them; then the action, refused by the draft check's own
 * words (Create Tournament's schema and kind rule, `tournament-create-action.ts`) before any save.
 */
import { BadRequestException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  DEFAULT_FORMAT,
  FORMAT_CARD_IDS,
  isFormatCardId,
  withCard,
  type FormatCardId,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { z } from 'zod';
import {
  createTournamentSchema,
  MAX_TOURNAMENT_CAP,
  rulesetCodeSchema,
} from '../../events/dto/events.dto';
import { catalogWeaponName } from '../../fighters/weapon-catalog.util';
import { createTournamentFaults } from '../../organizer-ai-assistant/tournament-create-action';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
  type DraftGate,
} from './draft-gate';
import { checkFormat, checkFormatInput } from './format-help';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { tournamentIdBySlug } from './readable-event';

/** A Tournament's code-level ruleset when Claude names none: the one `create_tournament` uses. */
const DEFAULT_RULESET = 'TF_v1';

export interface DraftTournamentArgs {
  event: string;
  name: string;
  slug: string;
  weapon?: string;
  ruleset?: string;
  /** The ruleset's version; none: its latest, as Create Tournament reads none. */
  rulesetVersion?: string;
  /** A format card by its id (S3), or a whole format (`check_format`'s shape); none: pools-single. */
  format?: FormatCardId | TournamentFormat;
  /** A team Tournament: its team size, and whether its line-ups are entered blind. */
  team?: { size: number; blindLineUp?: boolean };
  maxEntrants?: number;
  maxWaitlist?: number;
  color?: string;
}

/** A ruleset (and version) the Event's organisation cannot use refuses, as Create Tournament would. */
async function rulesetRefusal(
  deps: McpToolDeps,
  code: string,
  named: string | undefined,
  gate: DraftGate,
  caller: McpCaller,
): Promise<{ version: string } | McpRefusal> {
  const org = { organization_id: gate.orgId };
  try {
    return { version: await deps.events.usableRulesetVersion(code, named, org, caller.userId) };
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    const pair = named === undefined ? `"${code}"` : `"${code}" version ${named}`;
    return { refusal: `MyClash has no ruleset ${pair} that ${gate.event.name} can use.` };
  }
}

/** A format a save of it refuses, in the save's words: its rules, and a team's own. */
function formatRefusal(args: DraftTournamentArgs): McpRefusal | null {
  if (args.format === undefined) return null;
  const format = isFormatCardId(args.format) ? withCard(DEFAULT_FORMAT, args.format) : args.format;
  const { runs, issues } = checkFormat(format, args.team !== undefined);
  return runs ? null : { refusal: `MyClash cannot run this format: ${issues.join(' ')}` };
}

/** The action of every setting Claude named, as Create Tournament names them. */
function createAction(args: DraftTournamentArgs, weapon: string | undefined, version?: string) {
  const { team } = args;
  const set = <T>(key: string, value: T | undefined) =>
    value === undefined ? {} : { [key]: value };
  return {
    kind: 'create_tournament',
    name: args.name,
    slug: args.slug,
    ...set('weapon', weapon),
    rulesetCode: args.ruleset ?? DEFAULT_RULESET,
    ...set('rulesetVersion', version),
    ...set('format', args.format),
    ...(team ? { entrantKind: 'team', teamDefaultSize: team.size } : {}),
    ...set('blindLineUp', team?.blindLineUp),
    ...set('maxParticipants', args.maxEntrants),
    ...set('maxWaitlist', args.maxWaitlist),
    ...set('color', args.color),
  };
}

/** `draft_tournament`: a new Tournament, by name and slug, and every setting Claude names. */
export async function draftTournament(
  args: DraftTournamentArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const format = formatRefusal(args);
  if (format) return format;
  if (await tournamentIdBySlug(deps, event.id, args.slug)) {
    return { refusal: `${event.name} already has a Tournament "${args.slug}".` };
  }
  const weapon =
    args.weapon === undefined
      ? undefined
      : await catalogWeaponName(deps.supabase.service, args.weapon);
  if (weapon === null) {
    return { refusal: `MyClash has no weapon "${args.weapon}" in its catalogue.` };
  }
  const code = args.ruleset ?? DEFAULT_RULESET;
  const ruleset = await rulesetRefusal(deps, code, args.rulesetVersion, gate, caller);
  if (isRefusal(ruleset)) return ruleset;
  // A version named is stored as the registry names it; none is read at Apply, as a create reads it.
  const named = args.rulesetVersion === undefined ? undefined : ruleset.version;
  const action = createAction(args, weapon, named);
  // The draft check's own words, as `saveDraft` says a draft it saved failed, but nothing saved.
  const faults = createTournamentFaults(action, 'mcp');
  if (faults.length > 0) {
    return { refusal: `MyClash cannot use this draft: ${faults.join('; ').replace(/\.$/, '')}.` };
  }
  return saveDraft(gate, [action], caller, deps);
}

/**
 * Create Tournament's own name rule (2 to 200 characters), on the trimmed name: a name of spaces
 * would pass it and save a draft the shape check fails.
 */
const tournamentName = z.string().trim().pipe(createTournamentSchema.shape.name);

export function registerDraftTournament(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_tournament',
    {
      description:
        'Draft a new Tournament at an Event (`event`, its slug): its `name`, a `slug` (lowercase ' +
        'letters, digits and hyphens, new in the Event), a `weapon` by its MyClash catalogue name ' +
        'and a `ruleset` by its code (default TF_v1), with `rulesetVersion` (default its latest; ' +
        'list_rulesets). Its `format` is one of the format cards: ' +
        `${FORMAT_CARD_IDS.join(', ')} (default pools-single: Pools, then single elimination), ` +
        "or a whole format in check_format's shape (ask check_format first). `team` makes a " +
        'team Tournament: its team `size` (1 to 10) and `blindLineUp`; a team runs no Swiss, ' +
        'no double elimination and has no waiting list. `maxEntrants` caps the entrants, ' +
        '`maxWaitlist` the waiting list; `color` is its colour name. Say every setting to the ' +
        'person. The Tournament is created as a draft: publish it with draft_tournament_status. Its ' +
        'teams come after it, with draft_teams, or drawn with draft_team_draw.' +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        name: tournamentName,
        slug: createTournamentSchema.shape.slug,
        weapon: z.string().min(1).max(200).optional(),
        ruleset: rulesetCodeSchema.min(1).optional(),
        rulesetVersion: z.string().min(1).max(20).optional(),
        format: z
          .union([z.enum(FORMAT_CARD_IDS as [FormatCardId, ...FormatCardId[]]), checkFormatInput])
          .optional(),
        team: z
          .strictObject({
            size: z.number().int().min(1).max(10),
            blindLineUp: z.boolean().optional(),
          })
          .optional(),
        maxEntrants: z.number().int().min(1).max(MAX_TOURNAMENT_CAP).optional(),
        maxWaitlist: z.number().int().min(0).optional(),
        color: z.string().min(1).max(32).optional(),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_tournament', () => draftTournament(input, caller, deps)),
  );
}
