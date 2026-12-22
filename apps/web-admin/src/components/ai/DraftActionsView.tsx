'use client';

import type {
  PhotoMode,
  ReadableDraftAction,
  ReadableEventChange,
  ReadableMatch,
  ReadableMissing,
  ReadableName,
  ReadablePhase,
  ReadablePiste,
  ReadablePool,
} from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { nameOrUnknown } from '@myclash/ui';
import { FORMAT_CARD_WORDS } from '@/lib/format-card-words';
import { photoModeLabel } from '@/components/photos/photo-mode-label';
import { isListDraft, ListLines, type ListDraft } from './DraftListLines';
import { personName } from './person-name';
import { createSettingsParts, isTournamentDraft, tournamentParts } from './tournament-draft-parts';

/**
 * A draft's actions in words, one line each (ruling 993): the assistant page and the chat's
 * proposal card both show a draft through this view (ruling 995). The names come from the API
 * (`readable`, call U); the words are here, in EN and FR. A row the Event no longer has reads
 * as "a bout removed since", never as its id. A start shows on the Event's wall clock: each
 * placement carries the Event's zone.
 */
export function DraftActionsView({ actions }: { actions: ReadableDraftAction[] }) {
  const { t, locale } = useI18n();
  if (actions.length === 0) {
    return <p className="text-sm text-muted">{t('organizer.aiAssistant.readable.none')}</p>;
  }
  const bcp47 = localeToBcp47(locale);
  return (
    <ul className="space-y-1 text-sm text-foreground">
      {actions.map((action, index) => (
        <li key={index}>
          {action.kind === 'create_lices' ? (
            <NewPistesLine pistes={action.pistes} t={t} />
          ) : isListDraft(action) ? (
            <ListLines action={action} t={t} />
          ) : (
            actionLine(action, t, bcp47)
          )}
        </li>
      ))}
    </ul>
  );
}

/** Every action but new pistes (`NewPistesLine`) and those said as a list (`ListLines`): one line. */
type WordsAction = Exclude<ReadableDraftAction, { kind: 'create_lices' } | ListDraft>;

/**
 * Claude's new pistes (slice S4), in the order they are added: each by name, and its colour as a
 * swatch with its hex beside it, never the colour alone.
 */
function NewPistesLine({ pistes, t }: { pistes: ReadablePiste[]; t: Translator }) {
  return (
    <>
      {t('organizer.aiAssistant.readable.addPistes')}{' '}
      {pistes.map((piste, index) => (
        <span key={index}>
          {index > 0 ? ', ' : null}
          {piste.name ?? t('organizer.aiAssistant.readable.pisteNoName')}
          {piste.color ? (
            <>
              {' '}
              <span
                aria-hidden="true"
                className="inline-block h-3 w-3 rounded-sm border border-border align-middle"
                style={{ backgroundColor: piste.color }}
              />{' '}
              ({piste.color})
            </>
          ) : null}
        </span>
      ))}
    </>
  );
}

/** The action's main sentence, then its details after a dash. */
function actionLine(action: WordsAction, t: Translator, bcp47: string): string {
  const [main, ...details] = actionParts(action, t, bcp47);
  return details.length > 0 ? `${main} — ${details.join(', ')}` : main!;
}

const isMissing = (value: object): value is ReadableMissing => 'missing' in value;

/** When a Match starts: the day and the time, on the Event's clock. */
const START: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
};

/** A Tournament to create: its name, then each of its settings the draft names (S3: its card). */
function createParts(
  action: Extract<ReadableDraftAction, { kind: 'create_tournament' }>,
  t: Translator,
): string[] {
  return [
    action.name
      ? t('organizer.aiAssistant.readable.createTournament', { name: action.name })
      : t('organizer.aiAssistant.readable.createTournamentNoName'),
    ...(action.slug ? [t('organizer.aiAssistant.readable.slug', { slug: action.slug })] : []),
    ...(action.weapon
      ? [t('organizer.aiAssistant.readable.weapon', { weapon: action.weapon })]
      : []),
    ...(action.rulesetCode
      ? [t('organizer.aiAssistant.readable.ruleset', { ruleset: action.rulesetCode })]
      : []),
    ...(action.format
      ? [
          t('organizer.aiAssistant.readable.format', {
            format: t(FORMAT_CARD_WORDS[action.format].title),
          }),
        ]
      : []),
    ...createSettingsParts(action, t),
  ];
}

function actionParts(action: WordsAction, t: Translator, bcp47: string): string[] {
  if (isTournamentDraft(action)) return tournamentParts(action, t);
  switch (action.kind) {
    case 'create_tournament':
      return createParts(action, t);
    case 'generate_pools':
      return [
        poolsSentence(action, t),
        ...(action.schoolSeparation ? [t('organizer.aiAssistant.readable.clubsApart')] : []),
        ...(action.skillBalance ? [t('organizer.aiAssistant.readable.skillBalanced')] : []),
        ...(action.seed !== undefined
          ? [t('organizer.aiAssistant.readable.seed', { seed: action.seed })]
          : []),
        ...teamSpreadLine(action.teamSpread, t),
        ...(action.force ? [t('organizer.aiAssistant.readable.replacesPools')] : []),
      ];
    case 'generate_bracket':
      return [
        t('organizer.aiAssistant.readable.bracket', {
          tournament: tournamentName(action.tournament, t),
        }),
        ...(action.phaseType ? [phaseTypeWord(action.phaseType, t)] : []),
        ...(action.qualifyCount !== undefined
          ? [t('organizer.aiAssistant.readable.qualify', { count: action.qualifyCount })]
          : []),
        ...(action.bracketSize !== undefined
          ? [t('organizer.aiAssistant.readable.bracketSize', { size: action.bracketSize })]
          : []),
        ...(action.poolPhase ? [seededFrom(action.poolPhase, t)] : []),
        ...(action.force ? [t('organizer.aiAssistant.readable.replacesBracket')] : []),
      ];
    case 'schedule_match':
      return [scheduleSentence(action, t, bcp47)];
    case 'assign_referee':
      return [assignSentence(action, t)];
    case 'update_event':
    case 'set_event_status':
      return eventParts(action, t, bcp47);
    case 'rename_lice':
      return renameParts(action, t);
    case 'delete_lice':
      return deleteParts(action, t);
    case 'link_venue':
      return linkParts(action, t);
    case 'unsupported':
      return [t('organizer.aiAssistant.readable.unsupported')];
  }
}

/**
 * Claude's rename of one piste (slice S4), from the names the draft stored: a piste screen open on
 * the old name finds its piste by that name, so it stops showing it. A new name the API does not
 * show (it held an id) is said to be hidden, never worded as a piste.
 */
function renameParts(
  action: Extract<ReadableDraftAction, { kind: 'rename_lice' }>,
  t: Translator,
): string[] {
  const before = action.before ?? t('organizer.aiAssistant.readable.pisteNoName');
  const { after } = action;
  return [
    after === undefined
      ? t('organizer.aiAssistant.readable.renamePisteHidden', { before })
      : t('organizer.aiAssistant.readable.renamePiste', { before, after }),
    t('organizer.aiAssistant.readable.renamePisteScreen'),
  ];
}

/**
 * Claude's delete of one piste (slice S4), from what the draft stored: its bouts not yet fought
 * lose their piste and its scoring logins lose it, each said only when there is one.
 */
function deleteParts(
  action: Extract<ReadableDraftAction, { kind: 'delete_lice' }>,
  t: Translator,
): string[] {
  const { bouts, staffLogins, name } = action;
  const count = (n: number, one: string, many: string) =>
    n === 0 ? [] : [n === 1 ? t(one) : t(many, { count: n })];
  return [
    name === undefined
      ? t('organizer.aiAssistant.readable.deletePisteNoName')
      : t('organizer.aiAssistant.readable.deletePiste', { name }),
    ...count(
      bouts,
      'organizer.aiAssistant.readable.deletePisteBoutsOne',
      'organizer.aiAssistant.readable.deletePisteBouts',
    ),
    ...count(
      staffLogins,
      'organizer.aiAssistant.readable.deletePisteLoginsOne',
      'organizer.aiAssistant.readable.deletePisteLogins',
    ),
    t('organizer.aiAssistant.readable.deletePisteScreen'),
  ];
}

/** Claude's link of one of the club's venues (slice S4): the pistes it copies, by name, in order. */
function linkParts(
  action: Extract<ReadableDraftAction, { kind: 'link_venue' }>,
  t: Translator,
): string[] {
  const { venue } = action;
  const noName = t('organizer.aiAssistant.readable.pisteNoName');
  const pistes = action.copies.map((piste) => piste.name ?? noName).join(', ');
  return [
    venue === undefined
      ? t('organizer.aiAssistant.readable.linkVenueNoName')
      : t('organizer.aiAssistant.readable.linkVenue', { venue }),
    pistes
      ? t('organizer.aiAssistant.readable.linkVenueCopies', { pistes })
      : t('organizer.aiAssistant.readable.linkVenueCopiesNone'),
  ];
}

/** An Event's day (`YYYY-MM-DD`): a calendar day, the same in every zone. */
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

/**
 * One stored setting's value in words: a day, a kind, a photo mode, or as stored. No value is a
 * dash, whatever the setting; a value the API could not word is "(unknown)", never that dash.
 */
function eventValue(
  field: ReadableEventChange['field'],
  value: ReadableEventChange['before'],
  t: Translator,
  bcp47: string,
): string {
  if (value === null) return t('organizer.aiAssistant.readable.eventValueNone');
  if (typeof value !== 'string') return t('organizer.aiAssistant.readable.eventValueUnknown');
  if (field === 'startDate' || field === 'endDate') {
    return formatInZone(value, 'UTC', DAY, bcp47) || value;
  }
  if (field === 'eventKind') return t(`organizer.events.kinds.${value}`);
  if (field === 'photoMode') return photoModeLabel(value as PhotoMode, t);
  return value;
}

/**
 * Claude's Event drafts (slice S3): each setting before → after, and what follows (leagues
 * recomputed; who is told of a publish; the public pages gone on a return to draft).
 */
function eventParts(
  action: Extract<ReadableDraftAction, { kind: 'update_event' | 'set_event_status' }>,
  t: Translator,
  bcp47: string,
): string[] {
  if (action.kind === 'update_event') {
    return [
      t('organizer.aiAssistant.readable.eventSettings'),
      ...action.changes.map((change) => eventChangeLine(change, t, bcp47)),
      ...(action.recomputesLeagues ? [t('organizer.aiAssistant.readable.recomputesLeagues')] : []),
    ];
  }
  if (action.status === 'draft') return [t('organizer.aiAssistant.readable.unpublishEvent')];
  return [
    t('organizer.aiAssistant.readable.publishEvent'),
    t(
      action.announces
        ? 'organizer.aiAssistant.readable.announces'
        : 'organizer.aiAssistant.readable.announcesNobody',
    ),
  ];
}

/** "first day: 13 Feb 2027 → 20 Feb 2027": the value the draft was made against, and the new one. */
function eventChangeLine(change: ReadableEventChange, t: Translator, bcp47: string): string {
  return t('organizer.aiAssistant.readable.eventChange', {
    field: t(`organizer.aiAssistant.readable.eventFields.${change.field}`),
    before: eventValue(change.field, change.before, t, bcp47),
    after: eventValue(change.field, change.after, t, bcp47),
  });
}

function tournamentName(value: ReadableName, t: Translator): string {
  return isMissing(value) ? t('organizer.aiAssistant.readable.missing.tournament') : value.name;
}

function matchName(value: ReadableMatch | ReadableMissing, t: Translator): string {
  if (isMissing(value)) return t('organizer.aiAssistant.readable.missing.match');
  return t('organizer.aiAssistant.readable.match', {
    code: value.code,
    tournament: value.tournament,
  });
}

function poolName(value: ReadablePool | ReadableMissing, t: Translator): string {
  if (isMissing(value)) return t('organizer.aiAssistant.readable.missing.pool');
  return t('organizer.aiAssistant.readable.pool', {
    number: value.number,
    tournament: value.tournament,
  });
}

/** A phase's type in words: `pool`, `swiss`, `single_elim`, `double_elim` (`phase_type_check`). */
function phaseTypeWord(type: string, t: Translator): string {
  return t(`organizer.aiAssistant.readable.phaseTypes.${type}`);
}

function seededFrom(value: ReadablePhase | ReadableMissing, t: Translator): string {
  if (isMissing(value)) return t('organizer.aiAssistant.readable.missing.phase');
  const words = { phase: phaseTypeWord(value.type, t), tournament: value.tournament };
  // A later pool round says which (S2 part 2); round 1 reads as before.
  return value.round > 1
    ? t('organizer.aiAssistant.readable.seededFromRound', { ...words, round: value.round })
    : t('organizer.aiAssistant.readable.seededFrom', words);
}

function teamSpreadLine(spread: 'seed' | 'random' | 'rating' | undefined, t: Translator): string[] {
  if (spread === 'seed') return [t('organizer.aiAssistant.readable.teamSpreadSeed')];
  if (spread === 'random') return [t('organizer.aiAssistant.readable.teamSpreadRandom')];
  if (spread === 'rating') return [t('organizer.aiAssistant.readable.teamSpreadRating')];
  return [];
}

function poolsSentence(
  action: Extract<ReadableDraftAction, { kind: 'generate_pools' }>,
  t: Translator,
): string {
  const tournament = tournamentName(action.tournament, t);
  const { poolCount, targetSize } = action;
  if (poolCount === 1) return t('organizer.aiAssistant.readable.poolsOne', { tournament });
  if (poolCount !== undefined) {
    return t('organizer.aiAssistant.readable.poolsCount', { count: poolCount, tournament });
  }
  if (targetSize !== undefined) {
    return t('organizer.aiAssistant.readable.poolsSize', { size: targetSize, tournament });
  }
  return t('organizer.aiAssistant.readable.pools', { tournament });
}

function scheduleSentence(
  action: Extract<ReadableDraftAction, { kind: 'schedule_match' }>,
  t: Translator,
  bcp47: string,
): string {
  const where = {
    match: matchName(action.match, t),
    piste: isMissing(action.piste)
      ? t('organizer.aiAssistant.readable.missing.piste')
      : action.piste.name,
  };
  const time = formatInZone(action.startsAt, action.timezone, START, bcp47);
  return time
    ? t('organizer.aiAssistant.readable.schedule', { ...where, time })
    : t('organizer.aiAssistant.readable.scheduleNoTime', where);
}

function assignSentence(
  action: Extract<ReadableDraftAction, { kind: 'assign_referee' }>,
  t: Translator,
): string {
  const who = {
    // A roster referee with no name on record reads "Unknown referee", never a blank or an id.
    referee: isMissing(action.referee)
      ? t('organizer.aiAssistant.readable.missing.referee')
      : personName(nameOrUnknown(action.referee.name, 'referee', t), t),
    role: isMissing(action.role)
      ? t('organizer.aiAssistant.readable.missing.role')
      : action.role.name,
  };
  const target = action.pool
    ? poolName(action.pool, t)
    : action.match
      ? matchName(action.match, t)
      : null;
  return target
    ? t('organizer.aiAssistant.readable.assignTo', { ...who, target })
    : t('organizer.aiAssistant.readable.assign', who);
}
