/**
 * tournament-settings-draft.ts — `draft_tournament_settings`, Claude's draft of a Tournament's
 * settings (slice S5; rulings 1049, 1050, 1059.4, 1059.5). Marie tells Claude "make the Pools 7,
 * raise the cap to 64". The tool saves ONE draft of each setting that changes, with its value now,
 * and answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`, which
 * saves through the Tournament's own settings save, and only while each setting is as shown (the
 * engine's `tournament-settings-action.ts`).
 *
 * The order: the draft gate; the Tournament by its web address (`readableTournamentIn`); the
 * Tournament as it is now; the weapon in the catalogue; the ruleset and its version as the save
 * checks them; the changes (a setting already as asked is no change; a format by the save's own
 * equality, `sameFormat`); a format a save refuses (`checkFormat`, with a team's rule); the words
 * of what follows; the draft check; what MyClash refuses now, asked of its owners with no write
 * (`settingsMisfit`); then the save.
 */
import { BadRequestException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { stableStringify } from '@myclash/rulesets';
import {
  DEFAULT_FORMAT,
  FORMAT_CARD_IDS,
  formatOrDamaged,
  isFormatCardId,
  withCard,
  type FormatCardId,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { z } from 'zod';
import { createTournamentSchema, MAX_TOURNAMENT_CAP } from '../../events/dto/events.dto';
import { sameFormat } from '../../events/tournament-format';
import { catalogWeaponName } from '../../fighters/weapon-catalog.util';
import { rowActionFaults } from '../../organizer-ai-assistant/row-actions';
import {
  readTournamentSettings,
  settingsDto,
  settingsOf,
  tournamentSettingsAction,
  type SettingsField,
} from '../../organizer-ai-assistant/tournament-settings-action';
import {
  settingsMisfit,
  type SettingsRow,
} from '../../organizer-ai-assistant/tournament-settings-checks';
import { clearsOf, mayEndOf } from '../../organizer-ai-assistant/tournament-settings-words';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_NEXT,
  type DraftAnswer,
  type DraftGate,
} from './draft-gate';
import { checkFormat, checkFormatInput } from './format-help';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn } from './readable-event';

export interface DraftTournamentSettingsArgs {
  event: string;
  tournament: string;
  name?: string;
  /** The catalogue's name; null: no weapon. */
  weapon?: string | null;
  ruleset?: string;
  rulesetVersion?: string;
  /** A format card (its start, rounds and ending on the format now), or a whole format. */
  format?: FormatCardId | TournamentFormat;
  /** Null: no cap. */
  maxEntrants?: number | null;
  maxWaitlist?: number | null;
  color?: string | null;
  kind?: 'individual' | 'team';
  teamSize?: number | null;
}

type Changes = Partial<Record<SettingsField, unknown>>;

/** The weapon asked, as the catalogue names it; a refusal when it holds no such active weapon. */
async function weaponAsked(
  args: DraftTournamentSettingsArgs,
  deps: McpToolDeps,
): Promise<{ weapon?: string | null } | McpRefusal> {
  if (args.weapon === undefined || args.weapon === null) return { weapon: args.weapon };
  const weapon = await catalogWeaponName(deps.supabase.service, args.weapon);
  if (weapon === null)
    return { refusal: `MyClash has no weapon "${args.weapon}" in its catalogue.` };
  return { weapon };
}

/**
 * The ruleset asked, as the save checks it (`usableRulesetVersion`): a version named, as the
 * registry names it; none named, the save picks the code's own.
 */
async function rulesetAsked(
  args: DraftTournamentSettingsArgs,
  now: Record<SettingsField, unknown>,
  gate: DraftGate,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<{ version?: string } | McpRefusal> {
  if (args.ruleset === undefined && args.rulesetVersion === undefined) return {};
  const code = args.ruleset ?? String(now.rulesetCode ?? 'TF_v1');
  const org = { organization_id: gate.orgId };
  try {
    const version = await deps.events.usableRulesetVersion(
      code,
      args.rulesetVersion,
      org,
      caller.userId,
    );
    return args.rulesetVersion === undefined ? {} : { version };
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    const named = args.rulesetVersion === undefined ? '' : ` version ${args.rulesetVersion}`;
    return { refusal: `MyClash has no ruleset "${code}"${named} that ${gate.event.name} can use.` };
  }
}

/** The format asked: a card on the format now (its ranking and sizes kept), or a whole one. */
function formatAsked(row: SettingsRow, format: DraftTournamentSettingsArgs['format']) {
  if (!isFormatCardId(format)) return format;
  const stored = formatOrDamaged(row['format_json']);
  return withCard(stored === 'damaged' ? DEFAULT_FORMAT : stored, format);
}

/** The settings asked that differ from the Tournament now, by the save's names. */
function changesOf(
  args: DraftTournamentSettingsArgs,
  row: SettingsRow,
  asked: { weapon?: string | null; version?: string },
): Changes {
  const now = settingsOf(row);
  const wanted: Changes = {
    name: args.name,
    weapon: asked.weapon,
    rulesetCode: args.ruleset,
    rulesetVersion: asked.version,
    format: formatAsked(row, args.format),
    maxParticipants: args.maxEntrants,
    maxWaitlist: args.maxWaitlist,
    color: args.color,
    entrantKind: args.kind,
    teamDefaultSize: args.teamSize,
  };
  const changes: Changes = {};
  for (const [key, value] of Object.entries(wanted) as Array<[SettingsField, unknown]>) {
    if (value === undefined) continue;
    const same =
      key === 'format'
        ? sameFormat(row['format_json'], value as TournamentFormat)
        : stableStringify(now[key]) === stableStringify(value);
    if (!same) changes[key] = value;
  }
  return changes;
}

/**
 * The match rules go back to the new ruleset's on a move to another code, or to a club ruleset's
 * other version; a built-in's other version keeps them (the save's own rule, `moveKeepsRules`).
 */
function rulesResetOf(changes: Changes, row: SettingsRow, deps: McpToolDeps): boolean {
  if (changes.rulesetCode !== undefined) return true;
  if (changes.rulesetVersion === undefined) return false;
  const code = String(row['ruleset_code'] ?? 'TF_v1');
  return !deps.events.moveKeepsRules(code, code, String(changes.rulesetVersion));
}

/** The draft of `changes`, its words and every refusal; the gate and the Tournament are read. */
async function draftChanges(
  gate: DraftGate,
  row: SettingsRow,
  changes: Changes,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const db = deps.supabase.service;
  const sent = changes.format as TournamentFormat | undefined;
  if (sent !== undefined) {
    const team = (changes.entrantKind ?? row['entrant_kind']) === 'team';
    const { runs, issues } = checkFormat(sent, team);
    if (!runs) return { refusal: `MyClash cannot run this format: ${issues.join(' ')}` };
  }
  const words = {
    clears: clearsOf(row, changes),
    rulesReset: rulesResetOf(changes, row, deps),
    mayEnd: await mayEndOf(db, row, sent),
  };
  const action = tournamentSettingsAction(row, changes, words);
  const faults = rowActionFaults(action);
  if (faults.length > 0) {
    return { refusal: `MyClash cannot use this draft: ${faults.join('; ').replace(/\.$/, '')}.` };
  }
  // The changes as Apply sends them, parsed by the save's schema (one shape); the faults above
  // parsed them already, so the parse answers.
  const dto = settingsDto(changes) as Record<string, unknown>;
  const misfit = await settingsMisfit(db, deps.events, row, dto, caller.userId);
  if (misfit && 'conflict' in misfit) {
    return { refusal: `MyClash cannot make this change: ${misfit.conflict.message}` };
  }
  if (misfit) return { refusal: 'The Tournament changed while this draft was made. Ask again.' };
  return saveDraft(gate, [action], caller, deps);
}

/** `draft_tournament_settings`: change a Tournament's settings (ruling 1059.4). */
export async function draftTournamentSettings(
  args: DraftTournamentSettingsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const found = await readableTournamentIn(gate.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  const row = await readTournamentSettings(
    deps.supabase.service,
    gate.event.id,
    found.tournamentId,
  );
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!row) return noTournamentRefusal(args.tournament, gate.event);
  const weapon = await weaponAsked(args, deps);
  if (isRefusal(weapon)) return weapon;
  const ruleset = await rulesetAsked(args, settingsOf(row), gate, caller, deps);
  if (isRefusal(ruleset)) return ruleset;
  const changes = changesOf(args, row, { ...weapon, ...ruleset });
  if (Object.keys(changes).length === 0) {
    return { refusal: 'Nothing changes: the Tournament already has these settings.' };
  }
  return draftChanges(gate, row, changes, caller, deps);
}

/** Create Tournament's own name rule, on the trimmed name. */
const tournamentName = z.string().trim().pipe(createTournamentSchema.shape.name);

export function registerTournamentSettingsDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_tournament_settings',
    {
      description:
        "Draft a change of a Tournament's settings: `event` and `tournament` are slugs (from " +
        'event_info, which says each setting now). Give only the settings that change: `name`, ' +
        '`weapon` (the catalogue name; null: none), `ruleset` and `rulesetVersion` (refused once ' +
        'the Tournament has started: the audited re-pin is done in MyClash), `format` (a card, ' +
        `${FORMAT_CARD_IDS.join(', ')}, on the format now, or a whole format in check_format's ` +
        'shape), `maxEntrants` and `maxWaitlist` (null: no cap), `color` (null: none), `kind` ' +
        '(individual or team; refused once it has an entrant, Pools or a bracket) and `teamSize` ' +
        '(null: none). Its status, scoring, penalties, team rules and Armoury are changed in ' +
        'MyClash. Say each setting before and after, what a change of kind clears (`clears`), ' +
        "that the match rules go back to the new ruleset's when `rulesReset`, and that the " +
        'change may end the Tournament when `mayEnd`.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        name: tournamentName.optional(),
        weapon: z.string().min(1).max(200).nullable().optional(),
        ruleset: z.string().min(1).max(100).optional(),
        rulesetVersion: z.string().min(1).max(20).optional(),
        format: z
          .union([z.enum(FORMAT_CARD_IDS as [FormatCardId, ...FormatCardId[]]), checkFormatInput])
          .optional(),
        maxEntrants: z.number().int().min(1).max(MAX_TOURNAMENT_CAP).nullable().optional(),
        maxWaitlist: z.number().int().min(0).nullable().optional(),
        color: z.string().min(1).max(32).nullable().optional(),
        kind: z.enum(['individual', 'team']).optional(),
        teamSize: z.number().int().min(1).max(10).nullable().optional(),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) =>
      answer('draft_tournament_settings', () => draftTournamentSettings(input, caller, deps)),
  );
}
