/**
 * tournament-create-action.ts — `create_tournament`, a new Tournament from a draft (the chat's and
 * the form's since S3, Claude's since slice S5; rulings 1049, 1050, 1059.1). The ONE builder of
 * Create Tournament's request from an action: the draft check parses it with Create Tournament's
 * own schema and kind rule (`createTournamentFaults`), and Apply passes what that parse answers
 * (`createTournamentDto`). A draft that passes its check is the request Apply sends.
 *
 * Review M6: only a draft of Claude's (`source` `'mcp'`) is read for the whole create set Claude
 * sets: the ruleset version, the entrant kind, the team size and line-up, a whole format, the
 * caps and the colour. A draft of the chat or the form is read for its five fields (name, slug,
 * weapon, ruleset, a format card), the contract its model is told: a stray `maxParticipants` its
 * model wrote is never applied, nor shown.
 *
 * `format` is a card when it is text and a whole format when it is an object; the form and the
 * chat name a card only.
 */
import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_FORMAT,
  FORMAT_CARD_IDS,
  isFormatCardId,
  withCard,
} from '@myclash/types/tournament-format';
import { createTournamentSchema, type CreateTournamentDto } from '../events/dto/events.dto';
import { assertFitsKind } from '../events/tournament-kind';

type Action = Record<string, unknown>;

/** Who proposed a draft: `'mcp'` is Claude; the chat, the form (none) and the rest are not. */
export type DraftSource = string | null | undefined;

/** The fields only Claude's drafts are read for, as Create Tournament names them. */
const CLAUDE_FIELDS = [
  'rulesetVersion',
  'entrantKind',
  'teamDefaultSize',
  'blindLineUp',
  'maxParticipants',
  'maxWaitlist',
  'color',
] as const;

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/** A card as its format; a whole format as it is, from Claude only. */
function formatOf(format: unknown, claude: boolean): unknown {
  if (isFormatCardId(format)) return withCard(DEFAULT_FORMAT, format);
  return claude ? format : undefined;
}

/** Create Tournament's request as the action holds it, before its schema's parse. */
function createRequest(action: Action, source: DraftSource): Record<string, unknown> {
  const claude = source === 'mcp';
  const request: Record<string, unknown> = {
    name: action['name'],
    slug: action['slug'],
    rulesetCode: typeof action['rulesetCode'] === 'string' ? action['rulesetCode'] : 'TF_v1',
  };
  if (typeof action['weapon'] === 'string') request['weapon'] = action['weapon'];
  // None: "Pools, then single elimination", read so wherever a Tournament has no format.
  const format = formatOf(action['format'], claude);
  if (format !== undefined) request['format'] = format;
  for (const field of claude ? CLAUDE_FIELDS : []) {
    if (action[field] !== undefined) request[field] = action[field];
  }
  return request;
}

/** "Tournament format.cuts: …": a refusal of the schema by its field. */
const issueWords = (issue: { path: PropertyKey[]; message: string }) =>
  `Tournament ${issue.path.map(String).join('.')}: ${issue.message}`;

/**
 * What the draft check refuses in a `create_tournament` action: a name or a slug missing, a format
 * that is no card (the chat and the form), then Create Tournament's own schema and kind rule
 * (`assertFitsKind`) on the request Apply would send.
 */
export function createTournamentFaults(action: Action, source: DraftSource): string[] {
  const faults: string[] = [];
  if (!nonEmpty(action['name'])) faults.push('Tournament name is required');
  if (!nonEmpty(action['slug'])) faults.push('Tournament slug is required');
  const format = action['format'];
  if (source !== 'mcp' && format !== undefined && !isFormatCardId(format)) {
    faults.push(`Tournament format must be one of ${FORMAT_CARD_IDS.join(', ')}`);
  }
  if (faults.length > 0) return faults;
  const parsed = createTournamentSchema.safeParse(createRequest(action, source));
  if (!parsed.success) return parsed.error.issues.map(issueWords);
  try {
    assertFitsKind(parsed.data.entrantKind ?? 'individual', parsed.data);
    return [];
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    return [refused.message];
  }
}

/**
 * Create Tournament's request from a checked action, as its schema parses it: what Apply passes.
 * Apply asks the draft check first, so an action that fails here was never checked.
 */
export function createTournamentDto(action: Action, source: DraftSource): CreateTournamentDto {
  const parsed = createTournamentSchema.safeParse(createRequest(action, source));
  if (!parsed.success) {
    throw new BadRequestException(parsed.error.issues.map(issueWords).join('; '));
  }
  return parsed.data;
}
