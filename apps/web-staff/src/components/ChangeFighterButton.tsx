'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * "Change fighter" for one team (slice 2b, call 8): opens the fighter picker on its side. Live only
 * while the bout is in play and its clock is halted (`changeFighterLive`); shown only for a team
 * with a named member. Its screen-reader name says the team: two of them sit on the screen.
 */
export function ChangeFighterButton({
  teamName,
  live,
  onTap,
}: {
  teamName: string;
  live: boolean;
  onTap: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      data-testid="change-fighter"
      disabled={!live}
      aria-label={t('pad.changeFighter.buttonFor', { team: teamName })}
      onClick={onTap}
      className="mx-auto min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground hover:bg-border disabled:opacity-40 touch-manipulation"
    >
      {t('pad.changeFighter.button')}
    </button>
  );
}
