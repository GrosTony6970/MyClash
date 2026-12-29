// Shared referee/match-kind helpers for the personal space (/me): the localized
// label of what a duty covers, and the tournament-tab hash a referee
// entry deep-links to. Used by the event Overview page and the Schedule view so
// both read the kind identically.

import type { Translator } from '@myclash/next-i18n/client';
import { roundLabel } from '@myclash/ui';
import type { RefereeSlot } from './types';

type TFn = Translator;

/** What a duty covers: the fields of it that name it. */
export type DutyKind = Pick<RefereeSlot, 'matchKind' | 'roundToken' | 'swissRound'>;

/** The localized label of a duty's kind. A bracket round is named as the pad and the TV name it. */
export function matchKindLabel(
  t: TFn,
  { matchKind, roundToken, swissRound }: DutyKind,
): string | null {
  switch (matchKind) {
    case 'pool':
      return t('publicApp.me.hub.kindPool');
    case 'bracket':
      return roundLabel(roundToken, t);
    case 'swiss':
      return swissRound
        ? t('publicApp.me.hub.kindSwissRound', { round: swissRound })
        : t('publicApp.me.hub.kindSwiss');
    default:
      return null;
  }
}

/** Referee match-kind → the tournament tab a referee entry should deep-link to.
 *  Pool phases open the Pool List; bracket phases open the Bracket (where the
 *  referee's own match is highlighted); Swiss opens its own Swiss tab — it used
 *  to open Standings, a tab that is HIDDEN for a Swiss-only tournament, so the
 *  link landed on whatever the status default happened to be. Unknown/null keeps
 *  the prior no-hash behaviour (status-based default tab). */
export function matchKindHash(
  kind: string | null,
): '' | '#pools' | '#swiss' | '#standings' | '#bracket' {
  switch (kind) {
    case 'pool':
      return '#pools';
    case 'swiss':
      return '#swiss';
    case 'bracket':
      return '#bracket';
    default:
      return '';
  }
}
