import type {
  FormatInfo,
  ReadableDraftAction,
  ReadableTournamentChange,
  TournamentClear,
  TournamentSettingsField,
} from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';
import { statusLabel } from '@myclash/ui';
import { formatName } from '@/lib/format-card-words';

type TournamentDraft = Extract<
  ReadableDraftAction,
  { kind: 'set_tournament_status' | 'update_tournament' | 'delete_tournament' }
>;

const TOURNAMENT_KINDS: ReadonlySet<string> = new Set<TournamentDraft['kind']>([
  'set_tournament_status',
  'update_tournament',
  'delete_tournament',
]);

/** Is it one of Claude's Tournament drafts, which `tournamentParts` words? */
export const isTournamentDraft = (action: ReadableDraftAction): action is TournamentDraft =>
  TOURNAMENT_KINDS.has(action.kind);

/**
 * Claude's Tournament drafts in words (slice S5), for `DraftActionsView`, which is at its line
 * cap: a status draft, a settings draft (`tournamentSettingsParts`) or a delete.
 */
export function tournamentParts(action: TournamentDraft, t: Translator): string[] {
  if (action.kind === 'delete_tournament') return tournamentDeleteParts(action, t);
  return action.kind === 'update_tournament'
    ? tournamentSettingsParts(action, t)
    : tournamentStatusParts(action, t);
}

/** Each count a delete says, by its one and many words (literal keys: the i18n sweep). */
const GOES_WITH_IT = [
  [
    'registrations',
    'organizer.aiAssistant.readable.deleteTournamentRegistrationsOne',
    'organizer.aiAssistant.readable.deleteTournamentRegistrations',
  ],
  [
    'teams',
    'organizer.aiAssistant.readable.deleteTournamentTeamsOne',
    'organizer.aiAssistant.readable.deleteTournamentTeams',
  ],
  [
    'bouts',
    'organizer.aiAssistant.readable.deleteTournamentBoutsOne',
    'organizer.aiAssistant.readable.deleteTournamentBouts',
  ],
] as const;

/**
 * Claude's delete of a Tournament (slice S5): its registrations, teams and bouts go with it, each
 * said only when there is one, as counted when it was drafted.
 */
function tournamentDeleteParts(
  action: Extract<ReadableDraftAction, { kind: 'delete_tournament' }>,
  t: Translator,
): string[] {
  const tournament = action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');
  return [
    t('organizer.aiAssistant.readable.deleteTournament', { tournament }),
    ...GOES_WITH_IT.flatMap(([field, one, many]) => {
      const count = action[field];
      if (count === 0) return [];
      return [count === 1 ? t(one) : t(many, { count })];
    }),
  ];
}

/**
 * A status draft says where the Tournament shows: on the Event's public page, once the Event is
 * published when it was not then, or that it leaves it. A name the API does not show (it held an
 * id) is said to be hidden, never worded as a Tournament.
 */
function tournamentStatusParts(
  action: Extract<ReadableDraftAction, { kind: 'set_tournament_status' }>,
  t: Translator,
): string[] {
  const tournament = action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');
  if (action.status === 'draft') {
    return [t('organizer.aiAssistant.readable.unpublishTournament', { tournament })];
  }
  return [
    action.eventPublic
      ? t('organizer.aiAssistant.readable.publishTournament', { tournament })
      : t('organizer.aiAssistant.readable.publishTournamentLater', { tournament }),
  ];
}

/** Each setting a settings draft may change, by its words (literal keys: the i18n sweep). */
const FIELD_WORDS: Record<TournamentSettingsField, string> = {
  name: 'organizer.aiAssistant.readable.tournamentFields.name',
  weapon: 'organizer.aiAssistant.readable.tournamentFields.weapon',
  ruleset: 'organizer.aiAssistant.readable.tournamentFields.ruleset',
  rulesetVersion: 'organizer.aiAssistant.readable.tournamentFields.rulesetVersion',
  format: 'organizer.aiAssistant.readable.tournamentFields.format',
  maxEntrants: 'organizer.aiAssistant.readable.tournamentFields.maxEntrants',
  maxWaitlist: 'organizer.aiAssistant.readable.tournamentFields.maxWaitlist',
  color: 'organizer.aiAssistant.readable.tournamentFields.color',
  kind: 'organizer.aiAssistant.readable.tournamentFields.kind',
  teamSize: 'organizer.aiAssistant.readable.tournamentFields.teamSize',
};

/** What a change of kind clears, by its words. */
const CLEAR_WORDS: Record<TournamentClear, string> = {
  waitlist: 'organizer.aiAssistant.readable.tournamentClears.waitlist',
  format: 'organizer.aiAssistant.readable.tournamentClears.format',
  teamSize: 'organizer.aiAssistant.readable.tournamentClears.teamSize',
  lineUp: 'organizer.aiAssistant.readable.tournamentClears.lineUp',
  teamRules: 'organizer.aiAssistant.readable.tournamentClears.teamRules',
  seatWeapons: 'organizer.aiAssistant.readable.tournamentClears.seatWeapons',
  armoury: 'organizer.aiAssistant.readable.tournamentClears.armoury',
};

const KIND_WORDS: Record<string, string> = {
  team: 'organizer.aiAssistant.readable.tournamentKinds.team',
  individual: 'organizer.aiAssistant.readable.tournamentKinds.individual',
};

/**
 * One stored setting's value in words: a format by its parts, a kind, a colour by its name (a
 * colour the page has no word for as stored), or as stored. No value is a dash; a value the API
 * could not word is "(unknown)", never that dash.
 */
function settingValue(
  field: TournamentSettingsField,
  value: ReadableTournamentChange['before'],
  t: Translator,
): string {
  if (value === null) return t('organizer.aiAssistant.readable.eventValueNone');
  if (typeof value === 'object' && 'unknown' in value) {
    return t('organizer.aiAssistant.readable.eventValueUnknown');
  }
  if (typeof value === 'object') return formatWords(value, t).join(', ');
  if (field === 'kind' && Object.hasOwn(KIND_WORDS, value)) return t(KIND_WORDS[value as string]!);
  if (field === 'color') return statusLabel('color', String(value), t);
  return String(value);
}

/**
 * Claude's change of a Tournament's settings (slice S5): each setting before → after, then what
 * follows: what a change of kind clears, the match rules back to the new ruleset's, and a format
 * change that may end the Tournament.
 */
function tournamentSettingsParts(
  action: Extract<ReadableDraftAction, { kind: 'update_tournament' }>,
  t: Translator,
): string[] {
  const tournament = action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');
  const clears = action.clears.map((clear) => t(CLEAR_WORDS[clear])).join(', ');
  return [
    t('organizer.aiAssistant.readable.tournamentSettings', { tournament }),
    ...action.changes.map(({ field, before, after }) =>
      t('organizer.aiAssistant.readable.eventChange', {
        field: t(FIELD_WORDS[field]),
        before: settingValue(field, before, t),
        after: settingValue(field, after, t),
      }),
    ),
    ...(clears ? [t('organizer.aiAssistant.readable.tournamentClearsList', { clears })] : []),
    ...(action.rulesReset ? [t('organizer.aiAssistant.readable.rulesReset')] : []),
    ...(action.mayEnd ? [t('organizer.aiAssistant.readable.mayEnd')] : []),
  ];
}

/** A format in words: its name from its parts (the page's own words), then its sizes. */
function formatWords(format: FormatInfo, t: Translator): string[] {
  const { poolSize, bracketSize } = format;
  return [
    formatName(format, t),
    ...(poolSize === null
      ? []
      : [t('organizer.aiAssistant.readable.formatPoolSize', { size: poolSize })]),
    ...(bracketSize === null
      ? []
      : [t('organizer.aiAssistant.readable.bracketSize', { size: bracketSize })]),
  ];
}

/** A new Tournament's whole format: "format: (its name)", then its sizes. */
function formatParts(format: FormatInfo, t: Translator): string[] {
  const [name, ...sizes] = formatWords(format, t);
  return [t('organizer.aiAssistant.readable.format', { format: name! }), ...sizes];
}

/** The kind of entrant a new Tournament takes, when the draft sets it. */
function kindParts(
  action: Extract<ReadableDraftAction, { kind: 'create_tournament' }>,
  t: Translator,
): string[] {
  if (action.entrantKind === 'individual') {
    return [t('organizer.aiAssistant.readable.individualTournament')];
  }
  if (action.entrantKind !== 'team') return [];
  return [
    action.teamSize === undefined
      ? t('organizer.aiAssistant.readable.teamTournamentNoSize')
      : t('organizer.aiAssistant.readable.teamTournament', { size: action.teamSize }),
    ...(action.blindLineUp ? [t('organizer.aiAssistant.readable.blindLineUp')] : []),
  ];
}

/**
 * The settings only Claude's new Tournament holds (slice S5): its ruleset version, its kind, a
 * whole format, its caps and its colour, each said only when the draft sets it.
 */
export function createSettingsParts(
  action: Extract<ReadableDraftAction, { kind: 'create_tournament' }>,
  t: Translator,
): string[] {
  const { rulesetVersion: version, wholeFormat, maxEntrants, maxWaitlist, color } = action;
  return [
    ...(version ? [t('organizer.aiAssistant.readable.rulesetVersion', { version })] : []),
    ...kindParts(action, t),
    ...(wholeFormat ? formatParts(wholeFormat, t) : []),
    ...(maxEntrants === undefined
      ? []
      : [t('organizer.aiAssistant.readable.maxEntrants', { count: maxEntrants })]),
    ...(maxWaitlist === undefined
      ? []
      : [t('organizer.aiAssistant.readable.maxWaitlist', { count: maxWaitlist })]),
    ...(color
      ? [t('organizer.aiAssistant.readable.color', { color: statusLabel('color', color, t) })]
      : []),
  ];
}
