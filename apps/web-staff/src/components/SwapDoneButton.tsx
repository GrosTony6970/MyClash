'use client';

import { useId } from 'react';
import type { SwapDue } from '@myclash/types/team-swap';
import { useI18n } from '@myclash/next-i18n/client';
import { answerSwap } from '../offline/swap-answers';
import { SWAP_DUE_LOOK } from './ChangeFighterButton';

/**
 * "Swap done" for a team with no names (design decision 2b; slice 3a, call 17): the official saw the
 * swap, and the tablet has nobody to name. Shown on a team bout with a swap rule, under the team's
 * name; enabled only while a swap is due on its side, at a halt (`swapLight`). Its tap answers that
 * swap on this tablet, then the screen reads the answers again, so the light goes out. No network:
 * the answer stays on this tablet (ruling 1235).
 */
export function SwapDoneButton({
  matchId,
  teamName,
  due,
  reread,
  onFailed,
}: {
  matchId: string;
  teamName: string;
  /** The swap due on this side at this halt; null when none is. */
  due: SwapDue | null;
  /** `useSwapAnswers`' `reread`: called after the answer is written. */
  reread: () => void;
  onFailed: () => void;
}) {
  const { t } = useI18n();
  // The "Swap due" line describes the button: a screen reader hears it, as on the named side.
  const dueId = useId();
  async function answer(swap: SwapDue) {
    try {
      await answerSwap(matchId, [swap]);
    } catch {
      onFailed();
      return;
    }
    reread();
  }
  return (
    <div className="flex flex-col items-center gap-2">
      {due && (
        <p id={dueId} data-testid="swap-due" className="text-sm font-bold text-foreground">
          {t('pad.swap.due')}
        </p>
      )}
      <button
        type="button"
        data-testid="swap-done"
        disabled={due === null}
        aria-label={t('pad.swap.doneFor', { team: teamName })}
        aria-describedby={due ? dueId : undefined}
        onClick={() => {
          if (due) void answer(due);
        }}
        className={`mx-auto min-h-[44px] rounded-lg border-2 px-4 py-2 text-sm font-bold disabled:opacity-40 touch-manipulation ${due ? SWAP_DUE_LOOK : 'border-border bg-surface text-foreground'}`}
      >
        {t('pad.swap.done')}
      </button>
    </div>
  );
}
