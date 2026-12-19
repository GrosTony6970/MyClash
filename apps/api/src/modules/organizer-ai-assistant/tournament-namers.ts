/**
 * tournament-namers.ts — a draft's Tournament actions by name (slice S5), for `readable-draft.ts`,
 * which is near its line cap. A stored text holding an id is absent (`plainText`).
 */
import type { ReadableDraftAction } from '@myclash/types';
import { isFormatCardId } from '@myclash/types/tournament-format';
import { plainText } from '../../common/plain-text';
import { formatInfoOf } from '../events/format-info';
import { tournamentFormatSchema } from '../events/tournament-format';
import type { DraftSource } from './tournament-create-action';

type Action = Record<string, unknown>;

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const flag = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/** A whole format the action holds, in words; absent for a card, none, or one no save takes. */
function wholeFormat(value: unknown) {
  if (typeof value !== 'object' || value === null) return undefined;
  const parsed = tournamentFormatSchema.safeParse(value);
  return parsed.success ? formatInfoOf(parsed.data) : undefined;
}

/**
 * The settings only Claude's drafts are read for (review M6, `tournament-create-action.ts`), each
 * absent when the action does not set it.
 */
function claudeSettings(
  a: Action,
): Partial<Extract<ReadableDraftAction, { kind: 'create_tournament' }>> {
  const kind = a['entrantKind'];
  return {
    rulesetVersion: plainText(a['rulesetVersion']),
    entrantKind: kind === 'team' || kind === 'individual' ? kind : undefined,
    teamSize: count(a['teamDefaultSize']),
    blindLineUp: flag(a['blindLineUp']),
    wholeFormat: wholeFormat(a['format']),
    maxEntrants: count(a['maxParticipants']),
    maxWaitlist: count(a['maxWaitlist']),
    color: plainText(a['color']),
  };
}

/**
 * A new Tournament by its settings: what Apply creates, so a draft of the chat or the form shows
 * its five fields only.
 */
export function readableCreateTournament(a: Action, source: DraftSource): ReadableDraftAction {
  return {
    kind: 'create_tournament',
    name: plainText(a['name']),
    slug: plainText(a['slug']),
    weapon: plainText(a['weapon']),
    rulesetCode: plainText(a['rulesetCode']),
    ...(isFormatCardId(a['format']) ? { format: a['format'] } : {}),
    ...(source === 'mcp' ? claudeSettings(a) : {}),
  };
}
