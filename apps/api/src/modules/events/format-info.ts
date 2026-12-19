/**
 * format-info.ts — a Tournament's format in words, for Claude (slice S5): the one owner of
 * `FormatInfo`. `event_info` answers each Tournament's format with it, and Claude's Tournament
 * drafts their format; `myclash_formats` names the cards with `cardName`. English: the page words
 * the same parts in EN and FR itself.
 */
import { messages } from '@myclash/i18n';
import type { FormatInfo } from '@myclash/types';
import {
  cardOf,
  formatOrDamaged,
  type FormatCardId,
  type TournamentFormat,
} from '@myclash/types/tournament-format';

/** `two-rounds-single` → `twoRoundsSingle`: a card's key among the format screen's words. */
type CamelOf<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Head}${Capitalize<CamelOf<Tail>>}`
  : S;

const CARD_WORDS = messages.en.organizer.tournaments.formatCards.card;

/**
 * A card's plain name: its title on the Format step, in English (`format-card-words.ts`' keys);
 * "Custom" for a mix no card has.
 */
export const cardName = (id: FormatCardId | 'custom'): string =>
  CARD_WORDS[
    id.replace(/-(\w)/g, (_, first: string) => first.toUpperCase()) as CamelOf<
      FormatCardId | 'custom'
    >
  ].title;

/** A format in words: its card's name, its parts and its sizes. */
export function formatInfoOf(format: TournamentFormat): FormatInfo {
  const { start, poolRounds, ending, poolSize, bracketSize } = format;
  return { name: cardName(cardOf(format)), start, poolRounds, ending, poolSize, bracketSize };
}

/** A stored format in words; null when it cannot be read (ruling 69). */
export function storedFormatInfo(stored: unknown): FormatInfo | null {
  const format = formatOrDamaged(stored);
  return format === 'damaged' ? null : formatInfoOf(format);
}
