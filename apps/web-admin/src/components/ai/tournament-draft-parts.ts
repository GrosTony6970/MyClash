import type { ReadableDraftAction } from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';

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
