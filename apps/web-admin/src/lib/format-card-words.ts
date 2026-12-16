import type { FormatCardId } from '@myclash/types/tournament-format';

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
