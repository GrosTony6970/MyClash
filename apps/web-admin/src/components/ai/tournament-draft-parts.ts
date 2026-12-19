import type { FormatInfo, ReadableDraftAction } from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';
import { formatName } from '@/lib/format-card-words';

/**
 * Claude's Tournament drafts in words (slice S5), for `DraftActionsView`, which is at its line
 * cap. A status draft says where the Tournament shows: on the Event's public page, once the Event
 * is published when it was not then, or that it leaves it. A name the API does not show (it held
 * an id) is said to be hidden, never worded as a Tournament.
 */
export function tournamentStatusParts(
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

/** A format in words: its name from its parts (the page's own words), then its sizes. */
export function formatInfoParts(format: FormatInfo, t: Translator): string[] {
  const { poolSize, bracketSize } = format;
  return [
    t('organizer.aiAssistant.readable.format', { format: formatName(format, t) }),
    ...(poolSize === null
      ? []
      : [t('organizer.aiAssistant.readable.formatPoolSize', { size: poolSize })]),
    ...(bracketSize === null
      ? []
      : [t('organizer.aiAssistant.readable.bracketSize', { size: bracketSize })]),
  ];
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
    ...(wholeFormat ? formatInfoParts(wholeFormat, t) : []),
    ...(maxEntrants === undefined
      ? []
      : [t('organizer.aiAssistant.readable.maxEntrants', { count: maxEntrants })]),
    ...(maxWaitlist === undefined
      ? []
      : [t('organizer.aiAssistant.readable.maxWaitlist', { count: maxWaitlist })]),
    ...(color ? [t('organizer.aiAssistant.readable.color', { color })] : []),
  ];
}
