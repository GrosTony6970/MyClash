/**
 * tournament-namers.ts — a draft's Tournament actions by name (slice S5), for `readable-draft.ts`,
 * which is near its line cap. A stored text holding an id is absent (`plainText`).
 */
import type {
  ReadableDraftAction,
  ReadableTournamentChange,
  ReadableUnknown,
  TournamentClear,
  TournamentSettingsField,
} from '@myclash/types';
import { isFormatCardId } from '@myclash/types/tournament-format';
import { plainText } from '../../common/plain-text';
import { formatInfoOf, storedFormatInfo } from '../events/format-info';
import { tournamentFormatSchema } from '../events/tournament-format';
import type { DraftSource } from './tournament-create-action';
import { isCount } from './tournament-delete-action';
import { CLEARS } from './tournament-settings-action';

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

/** The save's names of the settings, by `event_info`'s (`TournamentSettingsField`). */
const SETTINGS_WORDS: Record<string, TournamentSettingsField> = {
  name: 'name',
  weapon: 'weapon',
  rulesetCode: 'ruleset',
  rulesetVersion: 'rulesetVersion',
  format: 'format',
  maxParticipants: 'maxEntrants',
  maxWaitlist: 'maxWaitlist',
  color: 'color',
  entrantKind: 'kind',
  teamDefaultSize: 'teamSize',
};

const UNKNOWN: ReadableUnknown = { unknown: true };

/**
 * A stored setting in words: a format by its parts, a number, a text (none when it holds an id),
 * null for no value. Anything else is unknown, never the value.
 */
function settingValue(field: string, value: unknown): ReadableTournamentChange['before'] {
  if (value === null) return field === 'format' ? (storedFormatInfo(null) ?? UNKNOWN) : null;
  if (field === 'format') return storedFormatInfo(value) ?? UNKNOWN;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return plainText(value) ?? UNKNOWN;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Claude's change of a Tournament's settings (slice S5), from what the draft stored: each setting
 * before → after, and what follows. A setting MyClash does not know is left out.
 */
export function readableUpdateTournament(a: Action): ReadableDraftAction {
  const changes = isObject(a['changes']) ? a['changes'] : {};
  const before = isObject(a['before']) ? a['before'] : {};
  const clears = Array.isArray(a['clears']) ? (a['clears'] as TournamentClear[]) : [];
  return {
    kind: 'update_tournament',
    tournament: plainText(a['name']),
    changes: Object.keys(changes)
      .filter((key) => Object.hasOwn(SETTINGS_WORDS, key))
      .map((key) => ({
        field: SETTINGS_WORDS[key]!,
        before: settingValue(key, before[key] ?? null),
        after: settingValue(key, changes[key]),
      })),
    clears: clears.filter((clear) => (CLEARS as readonly unknown[]).includes(clear)),
    rulesReset: a['rulesReset'] === true,
    mayEnd: a['mayEnd'] === true,
  };
}

/** Claude's delete of a Tournament (slice S5): its name and its counts, as the draft stored them. */
export function readableDeleteTournament(a: Action): ReadableDraftAction {
  return {
    kind: 'delete_tournament',
    tournament: plainText(a['name']),
    registrations: isCount(a['registrations']) ? a['registrations'] : 0,
    teams: isCount(a['teams']) ? a['teams'] : 0,
    bouts: isCount(a['bouts']) ? a['bouts'] : 0,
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
