'use client';

import { useI18n } from '@myclash/next-i18n/client';

/** The lit look of a side whose swap is due (slice 3a, call 17): a status wash, never the accent. */
export const SWAP_DUE_LOOK = 'border-warning bg-warning/15 text-warning hover:bg-warning/30';

/**
 * "Change fighter" for one team (slice 2b, call 8): opens the fighter picker on its side. Live only
 * while the bout is in play and its clock is halted (`changeFighterLive`); shown only for a team
 * with a named member. Its screen-reader name says the team: two of them sit on the screen. While a
 * swap is due on its side it is lit and reads "Swap due" (slice 3a, call 17): the words say it, not
 * the colour alone.
 */
export function ChangeFighterButton({
  teamName,
  live,
  due,
  onTap,
}: {
  teamName: string;
  live: boolean;
  due: boolean;
  onTap: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      data-testid="change-fighter"
      disabled={!live}
      aria-label={
        due
          ? t('pad.swap.dueFor', { team: teamName })
          : t('pad.changeFighter.buttonFor', { team: teamName })
      }
      onClick={onTap}
      className={`mx-auto min-h-[44px] rounded-lg border-2 px-4 py-2 text-sm font-bold disabled:opacity-40 touch-manipulation ${due ? SWAP_DUE_LOOK : 'border-border bg-surface text-foreground hover:bg-border'}`}
    >
      {due ? t('pad.swap.due') : t('pad.changeFighter.button')}
    </button>
  );
}
