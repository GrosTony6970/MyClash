import type { Translator } from '@myclash/next-i18n/client';
import {
  cardOf,
  type FormatCardId,
  type FormatEnding,
  type FormatStart,
  type TournamentFormat,
} from '@myclash/types/tournament-format';

/**
 * The words of each format card (S3): its title and its one plain sentence. The one owner of
 * these keys, for the Format step and tab and the assistant's drafts. Literal keys: the i18n
 * sweep reads literals only.
 */
export const FORMAT_CARD_WORDS: Record<FormatCardId | 'custom', { title: string; text: string }> = {
  'pools-single': {
    title: 'organizer.tournaments.formatCards.card.poolsSingle.title',
    text: 'organizer.tournaments.formatCards.card.poolsSingle.text',
  },
  'pools-double': {
    title: 'organizer.tournaments.formatCards.card.poolsDouble.title',
    text: 'organizer.tournaments.formatCards.card.poolsDouble.text',
  },
  'pools-only': {
    title: 'organizer.tournaments.formatCards.card.poolsOnly.title',
    text: 'organizer.tournaments.formatCards.card.poolsOnly.text',
  },
  'swiss-single': {
    title: 'organizer.tournaments.formatCards.card.swissSingle.title',
    text: 'organizer.tournaments.formatCards.card.swissSingle.text',
  },
  'bracket-only': {
    title: 'organizer.tournaments.formatCards.card.bracketOnly.title',
    text: 'organizer.tournaments.formatCards.card.bracketOnly.text',
  },
  'two-rounds-single': {
    title: 'organizer.tournaments.formatCards.card.twoRoundsSingle.title',
    text: 'organizer.tournaments.formatCards.card.twoRoundsSingle.text',
  },
  custom: {
    title: 'organizer.tournaments.formatCards.card.custom.title',
    text: 'organizer.tournaments.formatCards.card.custom.text',
  },
};

/** A start by its words (Custom's field); several pool rounds are said by `formatName`. */
export const START_WORDS: Record<FormatStart, string> = {
  pools: 'organizer.tournaments.formatCards.start.pools',
  swiss: 'organizer.tournaments.formatCards.start.swiss',
  'pools-swiss': 'organizer.tournaments.formatCards.start.poolsSwiss',
  none: 'organizer.tournaments.formatCards.start.none',
};

/** An ending by its words (Custom's field). */
export const ENDING_WORDS: Record<FormatEnding, string> = {
  none: 'organizer.tournaments.formatCards.ending.none',
  single_elim: 'organizer.tournaments.formatCards.ending.single',
  double_elim: 'organizer.tournaments.formatCards.ending.double',
};

/**
 * A format by its name: its card's title, or for a mix no card has, its start then its ending
 * ("3 pool rounds, then double elimination"); with no bracket, its start alone ("Pools, then
 * Swiss"). The drawing's label and every screen that names it.
 */
export function formatName(
  format: Pick<TournamentFormat, 'start' | 'poolRounds' | 'ending'>,
  t: Translator,
): string {
  const card = cardOf(format);
  if (card !== 'custom') return t(FORMAT_CARD_WORDS[card].title);
  const start =
    format.start === 'pools' && format.poolRounds > 1
      ? t('organizer.tournaments.formatCards.start.poolsRounds', { rounds: format.poolRounds })
      : t(START_WORDS[format.start]);
  if (format.ending === 'none') return start;
  return t('organizer.tournaments.formatCards.customName', {
    start,
    ending: t(ENDING_WORDS[format.ending]),
  });
}
