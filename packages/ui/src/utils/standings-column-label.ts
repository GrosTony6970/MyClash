import { STANDINGS_COLUMN_KEYS, standingsColumnWordKey } from '@myclash/types/word-keys';
import type { Translator } from '../types/translator';

// The key of each standings column's word lives in `@myclash/types/word-keys` (ruling 1141: the
// API words the same columns); this file words a column with the screen's `t`.
export { STANDINGS_COLUMN_KEYS };

/**
 * A standings column's title on a screen and in a file: the stat's word in the reader's
 * language, or, for a column no list knows (a custom ruleset's own stat), the ruleset's label.
 */
export function standingsColumnLabel(
  column: { key: string; label: string },
  t: Translator,
): string {
  const key = standingsColumnWordKey(column.key);
  return key ? t(key) : column.label;
}
