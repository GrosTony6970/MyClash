'use client';

import { Modal } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { SwapPicker } from '../hooks/useFighterPicker';
import { SideList, useFocusBackAfterPress } from './WhoStartsDialog';

const SECONDARY =
  'min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border';

/**
 * "Swap due" at Resume (slice 3a, call 17; rulings 1227, 1283): each side a swap is due on. A named
 * team shows the picker's list with the next Fighter chosen; a team with no names shows one line.
 * "Swap" writes the changes and the answers, then resumes; "Not now" answers, keeps who is on, and
 * resumes; "Back" (and Escape) writes nothing and presses nothing. The logic is `useFighterPicker`;
 * this draws it.
 *
 * It is the shared `Modal`, so the Space bar leaves the clock alone while it is up (`MatchView`).
 * The keyboard: the list's pick first, then "Back", "Not now" and "Swap", which stays off until
 * each named team has a pick.
 */
export function SwapDueDialog({ picker }: { picker: SwapPicker }) {
  const { t } = useI18n();
  const { swap } = picker;
  useFocusBackAfterPress(swap !== null, picker.pressing);
  return (
    <Modal
      open={swap !== null}
      onClose={picker.cancel}
      title={t('pad.swap.due')}
      footer={<Footer picker={picker} />}
    >
      <div className="flex flex-col gap-4">
        {swap?.sides.map((side) => (
          <SideList
            key={side.corner}
            side={side}
            chosen={picker.picks[side.corner] ?? null}
            onPick={(key) => picker.pick(side.corner, key)}
          />
        ))}
        {swap?.lines.map((line) => (
          <p
            key={line.corner}
            data-testid="swap-due-line"
            data-corner={line.corner}
            className="text-sm font-bold text-foreground"
          >
            {t('pad.swap.nowFor', { team: line.teamName })}
          </p>
        ))}
        {!picker.ready && (
          <p role="status" className="text-sm text-foreground-secondary">
            {t('pad.changeFighter.pick')}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** "Back", "Not now", then "Swap", the one strong button. */
function Footer({ picker }: { picker: SwapPicker }) {
  const { t } = useI18n();
  return (
    <>
      <button type="button" data-testid="swap-back" onClick={picker.cancel} className={SECONDARY}>
        {t('pad.swap.back')}
      </button>
      <button
        type="button"
        data-testid="swap-not-now"
        onClick={() => void picker.notNow()}
        className={SECONDARY}
      >
        {t('pad.swap.notNow')}
      </button>
      <button
        type="button"
        data-testid="swap-confirm"
        disabled={!picker.ready}
        onClick={() => void picker.confirm()}
        className="min-h-[44px] rounded-lg bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-accent-hover disabled:opacity-40"
      >
        {t('pad.swap.swap')}
      </button>
    </>
  );
}
