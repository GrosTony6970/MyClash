import type { Translator } from '@myclash/next-i18n/client';
import type { ConfirmOptions } from '@myclash/ui';

interface Asked {
  /** The side that forfeits, or that loses under an override. */
  name: string;
  opponent: string;
  bout: string;
  reason: string;
  /** The losing and the winning score an override states; null for a forfeit. */
  override: [string, string] | null;
  /** The answer to "can continue?"; null when the rules decide it, `team` when nobody asks. */
  goesOn: boolean | null | 'team';
  pool: boolean;
}

/** The question before a forfeit or an override: who, which bout, and what follows (UX U1). */
export function forfeitConfirm(t: Translator, asked: Asked): ConfirmOptions {
  const { name, opponent, bout, reason, override } = asked;
  if (override) {
    return {
      title: t('organizer.matchDetail.overrideQuestion', { opponent, bout }),
      description: t('organizer.matchDetail.overrideQuestionBody', {
        ...{ opponent, name, reason },
        won: override[1],
        lost: override[0],
      }),
      confirmLabel: t('organizer.bracketPage.overrideTitle'),
      cancelLabel: t('common.cancel'),
      danger: true,
    };
  }
  return {
    title: t('organizer.matchDetail.forfeitQuestion', { name, bout }),
    description: [t('organizer.matchDetail.forfeitQuestionReason', { reason }), after(t, asked)]
      .filter(Boolean)
      .join(' '),
    confirmLabel: t('organizer.bracketPage.forfeitTitle'),
    cancelLabel: t('common.cancel'),
    danger: true,
  };
}

function after(t: Translator, { goesOn, name, pool }: Asked): string {
  if (goesOn === 'team' || goesOn === true)
    return t('organizer.matchDetail.forfeitGoesOn', { name });
  if (goesOn === null) return t('organizer.matchDetail.forfeitByRules', { name });
  return pool
    ? t('organizer.matchDetail.forfeitLeavesPool', { name })
    : t('organizer.matchDetail.forfeitLeaves', { name });
}
