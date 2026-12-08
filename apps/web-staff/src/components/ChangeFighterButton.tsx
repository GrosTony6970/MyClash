'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { SeriesPlan } from '@myclash/types';

/** The lit look of a side whose swap is due (slice 3a, call 17): a status wash, never the accent. */
export const SWAP_DUE_LOOK = 'border-warning bg-warning/15 text-warning hover:bg-warning/30';

/** The button's two words, a key each: what it reads, and its name with the team. */
export interface FighterButtonLabel {
  button: string;
  buttonFor: string;
}

const CHANGE_FIGHTER: FighterButtonLabel = {
  button: 'pad.changeFighter.button',
  buttonFor: 'pad.changeFighter.buttonFor',
};

const WRONG_FIGHTER: FighterButtonLabel = {
  button: 'pad.duel.wrongFighter',
  buttonFor: 'pad.duel.wrongFighterFor',
};

/**
 * The button's words on a bout of this plan: "Wrong Fighter" on a series of duels (ruling 1309: a
 * Reserve takes only a duel not started, ruling 1243), "Change fighter" on any other.
 */
export const fighterButtonLabel = (plan: SeriesPlan): FighterButtonLabel =>
  plan.duels ? WRONG_FIGHTER : CHANGE_FIGHTER;

/**
 * Whether a team side's halt button is live (`live`: `changeFighterLive`). On a series of duels
 * only while a duel runs, never at the break after one: there it would write to a closed duel
 * (race 6b-5). Any other bout: `live`, as before.
 */
export const fighterButtonLive = (live: boolean, plan: SeriesPlan, awaitingStart: boolean) =>
  live && !(plan.duels && awaitingStart);

/**
 * "Change fighter" for one team (slice 2b, call 8): opens the fighter picker on its side. Live only
 * while the bout is in play and its clock is halted (`changeFighterLive`); shown only for a team
 * with a named member. Its screen-reader name says the team: two of them sit on the screen. While a
 * swap is due on its side it is lit and reads "Swap due" (slice 3a, call 17): the words say it, not
 * the colour alone. On a series of duels it reads "Wrong Fighter" (`label`, `fighterButtonLabel`;
 * the bout screen always says it; "Change fighter" when absent).
 */
export function ChangeFighterButton({
  teamName,
  live,
  due,
  label = CHANGE_FIGHTER,
  onTap,
}: {
  teamName: string;
  live: boolean;
  due: boolean;
  label?: FighterButtonLabel;
  onTap: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      data-testid="change-fighter"
      disabled={!live}
      aria-label={
        due ? t('pad.swap.dueFor', { team: teamName }) : t(label.buttonFor, { team: teamName })
      }
      onClick={onTap}
      className={`mx-auto min-h-[44px] rounded-lg border-2 px-4 py-2 text-sm font-bold disabled:opacity-40 touch-manipulation ${due ? SWAP_DUE_LOOK : 'border-border bg-surface text-foreground hover:bg-border'}`}
    >
      {due ? t('pad.swap.due') : t(label.button)}
    </button>
  );
}
