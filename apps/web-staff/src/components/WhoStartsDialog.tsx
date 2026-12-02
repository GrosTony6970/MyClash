'use client';

import { useId } from 'react';
import { Modal } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import {
  pickerEntryLabel,
  reserveMark,
  type FighterPicker,
  type PickerEntry,
  type SideQuestion,
} from '../hooks/useFighterPicker';

/**
 * "Who starts?" (slice 2b, call 7): both named sides at once, at the Start of a team bout and at
 * each "Start round N". The logic is `useFighterPicker`; this draws it.
 *
 * It is the shared `Modal`, so the Space bar leaves the clock alone while it is up (`MatchView`).
 * At a round break it opens over the break's screen; Cancel goes back to it. Cancel comes FIRST
 * in the footer, as on the pad's other questions. Confirm stays off until each team has a pick.
 */
export function WhoStartsDialog({ picker }: { picker: FighterPicker }) {
  const { t } = useI18n();
  const { question } = picker;
  const title =
    question?.occasion.kind === 'round'
      ? t('pad.whoStarts.titleRound', { round: question.occasion.round })
      : t('pad.whoStarts.title');
  return (
    <Modal
      open={question !== null}
      onClose={picker.cancel}
      title={title}
      footer={<Footer picker={picker} />}
    >
      <div className="flex flex-col gap-4">
        {question?.sides.map((side) => (
          <SideList
            key={side.corner}
            side={side}
            chosen={picker.picks[side.corner] ?? null}
            onPick={(key) => picker.pick(side.corner, key)}
          />
        ))}
        {!picker.ready && (
          <p role="status" className="text-sm text-foreground-secondary">
            {t('pad.whoStarts.pickEach')}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Cancel, then Confirm, which stays off until each team has a pick. */
function Footer({ picker }: { picker: FighterPicker }) {
  const { t } = useI18n();
  return (
    <>
      <button
        type="button"
        onClick={picker.cancel}
        className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
      >
        {t('common.cancel')}
      </button>
      <button
        type="button"
        data-testid="who-starts-confirm"
        disabled={!picker.ready}
        onClick={() => void picker.confirm()}
        className="min-h-[44px] rounded-lg bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-accent-hover disabled:opacity-40"
      >
        {t('pad.whoStarts.confirm')}
      </button>
    </>
  );
}

/** One team's list: its seats, then its Reserves. The pick is the strong chip (DESIGN.md). */
export function SideList({
  side,
  chosen,
  onPick,
}: {
  side: SideQuestion;
  chosen: string | null;
  onPick: (key: string) => void;
}) {
  const nameId = useId();
  // One pick per team: a radio group named by the team (Tab to an entry, Space or Enter picks it).
  return (
    <div data-testid="who-starts-side" data-corner={side.corner}>
      <p id={nameId} className="mb-2 text-sm font-bold uppercase tracking-wide text-foreground">
        {side.teamName}
      </p>
      <div role="radiogroup" aria-labelledby={nameId} className="flex flex-col gap-2">
        {side.entries.map((entry) => (
          <EntryButton
            key={entry.key}
            entry={entry}
            number={side.number}
            selected={entry.key === chosen}
            onPick={() => onPick(entry.key)}
          />
        ))}
      </div>
    </div>
  );
}

function EntryButton({
  entry,
  number,
  selected,
  onPick,
}: {
  entry: PickerEntry;
  number: number;
  selected: boolean;
  onPick: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-testid="who-starts-entry"
      onClick={onPick}
      className={[
        'flex min-h-[48px] w-full items-center gap-3 rounded-lg border-2 px-4 py-2 text-left touch-manipulation',
        selected
          ? 'border-strong bg-strong text-strong-foreground'
          : 'border-border bg-surface text-foreground hover:bg-background',
      ].join(' ')}
    >
      {entry.seat !== null && <span className="w-6 font-mono font-bold">{entry.seat}</span>}
      <span className="font-bold">{pickerEntryLabel(entry, t)}</span>
      {entry.seat === null && (
        <span className={selected ? 'text-sm' : 'text-sm text-foreground-secondary'}>
          {reserveMark(number, t)}
        </span>
      )}
    </button>
  );
}
