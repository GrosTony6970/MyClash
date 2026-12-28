import { roundLabel, type Translator } from '@myclash/ui';

/**
 * The usual name of a bout's round, on a picture; null when no word names it. The bout for third place has the final's
 * own token in a single elimination: `bronze` is asked first.
 */
export const roundOf = (
  { token, bronze }: { token?: string | null; bronze?: boolean },
  t: Translator,
): string | null => (bronze ? t('common.bracket.bronzeMatch') : roundLabel(token, t));
