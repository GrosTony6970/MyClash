import { removedProfileCode } from '@myclash/types/removed-profile';
import type { Translator } from '@myclash/next-i18n/client';

/**
 * A person's name, as a draft says it. MyClash stores an erased person's in English, "Removed profile
 * 1a2b3c4d": it is said in the reader's language (ruling 1067). Every name of a person in a draft goes
 * through here. A Club's, a team's or a piste's does not: it stands as it was typed.
 */
export function personName(name: string, t: Translator): string {
  const code = removedProfileCode(name);
  return code === null ? name : t('organizer.aiAssistant.readable.personErased', { code });
}
