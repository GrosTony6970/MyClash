'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { failureMessage, type ApiFailure } from '@myclash/api-client';
import type { GearResult, WeaponStatus } from '../../src/lib/useGear';

interface Props {
  weapon: WeaponStatus;
  /** Resolves to null once the result is recorded, or to why it is not. */
  onRecord: (result: GearResult, reason?: string) => Promise<ApiFailure | null>;
}

/** What came of the last tap: still on its way, or why it is not recorded. */
interface TapAnswer {
  saving: boolean;
  failure: ApiFailure | null;
}

// Literal keys, never a template — a computed t() key is invisible to
// t-key-references.test.ts, so its French string would ship missing.
const RESULT_KEYS: Record<GearResult, string> = {
  pass: 'scoring.gear.resultPass',
  fail: 'scoring.gear.resultFail',
  conditional: 'scoring.gear.resultConditional',
};

const RESULT_TONE: Record<GearResult, string> = {
  pass: 'text-success',
  fail: 'text-danger',
  conditional: 'text-warning',
};

const RESULT_OUTLINE: Record<GearResult, string> = {
  pass: 'border-success text-success',
  conditional: 'border-warning text-warning',
  fail: 'border-danger text-danger',
};

/** The taps of one row: what is open on it, and what came of the last one. */
function useTaps(onRecord: Props['onRecord']) {
  const [asking, setAsking] = useState(false);
  const [recheck, setRecheck] = useState(false);
  const [answer, setAnswer] = useState<TapAnswer>({ saving: false, failure: null });

  // Every tap records a check of its own, so the buttons wait for the answer: on a slow network
  // nothing moved, and the volunteer tapped again. A result that did not save leaves the row as it
  // is, with the reason typed and why beside it; one that did closes the re-check the volunteer
  // opened. One whose answer was lost may be recorded: the newest check counts, so a second tap is safe.
  const record = async (result: GearResult, reason?: string) => {
    setAnswer({ saving: true, failure: null });
    const failure = await onRecord(result, reason);
    setAnswer({ saving: false, failure });
    if (failure) return;
    setAsking(false);
    setRecheck(false);
  };

  // A failure is the last tap's: opening or closing a box leaves it behind.
  const show = (set: (open: boolean) => void, open: boolean) => {
    setAnswer({ saving: false, failure: null });
    set(open);
  };

  return { asking, setAsking, recheck, setRecheck, answer, record, show };
}

/**
 * One weapon's state and its actions.
 *
 * An already-passed weapon collapses to its result plus a Re-check button,
 * because the common case is that there is nothing left to do — expanding three
 * buttons for every already-cleared weapon would bury the ones that still need
 * attention.
 */
export function WeaponRow({ weapon, onRecord }: Props) {
  const { asking, setAsking, recheck, setRecheck, answer, record, show } = useTaps(onRecord);

  if (asking) {
    return (
      <ConditionalReason
        weaponName={weapon.weaponName}
        answer={answer}
        onCancel={() => show(setAsking, false)}
        onSave={(reason) => void record('conditional', reason)}
      />
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{weapon.weaponName}</span>
        <WeaponState weapon={weapon} />
      </div>

      <WeaponReason reason={weapon.reason} />

      {weapon.result !== null && !recheck ? (
        <RecheckButton onClick={() => show(setRecheck, true)} />
      ) : (
        <ResultButtons
          answer={answer}
          onTap={(result) =>
            result === 'conditional' ? show(setAsking, true) : void record(result)
          }
          onCancel={recheck ? () => show(setRecheck, false) : undefined}
        />
      )}
    </div>
  );
}

/**
 * Why a weapon was passed conditionally, on its own line.
 *
 * It used to be appended to the state label as ` · {reason}`. A reason is a
 * sentence — "left elbow armour is thin" — and inline it pushed the state off
 * the row on a phone-width tablet, hiding the one word the volunteer came for.
 */
function WeaponReason({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return <p className="mt-1 text-sm text-muted">{reason}</p>;
}

/**
 * A weapon already carrying a result collapses to this, because the common case
 * is that there is nothing left to do — three buttons on every cleared weapon
 * would bury the ones that still need attention.
 */
function RecheckButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-2 min-h-[44px] rounded-lg border border-border px-4 text-sm font-semibold"
    >
      {t('scoring.gear.recheck')}
    </button>
  );
}

/**
 * Pass is one tap. Fail is one tap. Conditional opens the reason prompt —
 * it is the only one of the three that stops for input, because a conditional
 * with no text is indistinguishable from a pass at the piste.
 *
 * ── Three outlines, none of them filled ─────────────────────────────────────
 * Pass used to carry `bg-accent`, as the expected one-tap action. Two things
 * went wrong with that. The accent IS red (`--color-accent: #b91c1c`), so a
 * filled Pass sat beside a red-outlined Fail and borrowed its meaning; and a
 * filled button in a row of outlines reads as the CHOSEN one, so volunteers
 * took an unchecked weapon for one already passed. There is no selected state
 * here at all — a recorded result collapses this strip to `Re-check`.
 *
 * So none of the three is emphasised. Each keeps its own tone, which is the
 * colour its result will be shown in afterwards.
 */
function ResultButtons({
  answer,
  onTap,
  onCancel,
}: {
  answer: TapAnswer;
  onTap: (result: GearResult) => void;
  /** Closes a re-check opened by mistake; absent on a weapon not checked yet. */
  onCancel?: () => void;
}) {
  const { t } = useI18n();

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {(['pass', 'conditional', 'fail'] as const).map((result) => (
        <button
          key={result}
          type="button"
          disabled={answer.saving}
          onClick={() => onTap(result)}
          className={`min-h-[44px] flex-1 rounded-lg border px-4 text-sm font-bold [touch-action:manipulation] disabled:opacity-40 ${RESULT_OUTLINE[result]}`}
        >
          {t(RESULT_KEYS[result])}
        </button>
      ))}
      {onCancel && (
        <button
          type="button"
          disabled={answer.saving}
          onClick={onCancel}
          className="min-h-[44px] rounded-lg border border-border px-4 text-sm font-semibold disabled:opacity-40"
        >
          {t('scoring.gear.cancel')}
        </button>
      )}
      <SavingNote {...answer} />
    </div>
  );
}

/** The answer to a tap, until the result itself is on the row: the server's own reason when it has one. */
function SavingNote({ saving, failure }: TapAnswer) {
  const { t } = useI18n();
  return (
    <>
      <p role="status" className={saving ? 'w-full text-sm text-muted' : 'sr-only'}>
        {saving ? t('scoring.gear.saving') : ''}
      </p>
      {failure && (
        <p role="alert" className="w-full text-sm text-danger">
          {failureMessage(failure, t, t('scoring.desk.actionError'))}
        </p>
      )}
    </>
  );
}

/**
 * The result, at `text-base` — larger than the weapon name beside it.
 *
 * Deliberate: the volunteer already knows which weapon they are holding, and
 * this is the word they are looking for across a table. At `text-xs` it was the
 * smallest thing on a row whose whole purpose is to carry it.
 */
function WeaponState({ weapon }: { weapon: WeaponStatus }) {
  const { t } = useI18n();
  if (!weapon.result) {
    return <span className="text-base text-muted">{t('scoring.gear.notChecked')}</span>;
  }

  return (
    <span className={`text-base font-semibold ${RESULT_TONE[weapon.result]}`}>
      {t(RESULT_KEYS[weapon.result])}
    </span>
  );
}

/**
 * The one path that stops for input.
 *
 * Pass is one tap. Fail is one tap. Conditional cannot be saved without a
 * reason — by the time it reaches the piste, a conditional with no text is
 * indistinguishable from a pass, and the referee has no way to know what to
 * watch for. The API and the table refuse it too; this is what makes the
 * refusal legible instead of an error toast.
 */
function ConditionalReason({
  weaponName,
  answer,
  onCancel,
  onSave,
}: {
  weaponName: string;
  answer: TapAnswer;
  onCancel: () => void;
  onSave: (reason: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const canSave = reason.trim().length > 0 && !answer.saving;

  return (
    <div className="rounded-lg border border-warning bg-surface p-3">
      <p className="text-sm font-semibold text-foreground">{weaponName}</p>
      <label htmlFor="gear-reason" className="mt-1 block text-xs text-warning">
        {t('scoring.gear.conditionalPrompt')}
      </label>
      <textarea
        id="gear-reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        rows={2}
        className="mt-1 w-full rounded border border-border bg-background px-3 py-2 text-sm text-foreground"
      />
      <SavingNote {...answer} />
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          disabled={answer.saving}
          onClick={onCancel}
          className="min-h-[44px] rounded-lg border border-border px-4 text-sm font-semibold disabled:opacity-40"
        >
          {t('scoring.gear.cancel')}
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => onSave(reason.trim())}
          className="min-h-[44px] rounded-lg bg-accent px-4 text-sm font-bold text-accent-foreground disabled:opacity-40"
        >
          {t('scoring.gear.saveConditional')}
        </button>
      </div>
    </div>
  );
}
