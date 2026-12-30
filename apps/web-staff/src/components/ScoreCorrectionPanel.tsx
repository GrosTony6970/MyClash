'use client';

/**
 * ScoreCorrectionPanel — "credit red 2 points" (ruling 2054), from Match actions.
 *
 * The head referee comes to the table with a mistake. The panel adds points to one side, or takes
 * some, and shows the score it gives before the press. `lib/score-correction.ts` says when it is
 * open, and why a bout that has ended is sent straight to the server.
 */

import { useState } from 'react';
import { failureCode, type ApiFailure } from '@myclash/api-client';
import { SCORE_CORRECTION_MAX } from '@myclash/types/score-correction';
import { useI18n } from '@myclash/next-i18n/client';
import { sideOf, type BoutSides } from '../lib/bout-sides';
import { keepThenSend } from '../lib/direct-card';
import { refusalMessage } from '../lib/refusal-copy';
import { correctEnded, type CorrectionDoor } from '../lib/score-correction';
import { queueCorrection, type NewCorrection } from '../offline/correction-queue';
import type { BoutNames } from '../offline/db';
import type { SyncEngine } from '../offline/sync';

type Corner = 'red' | 'blue';

export interface ScoreCorrectionPanelProps {
  apiUrl: string;
  matchId: string;
  door: CorrectionDoor;
  sides: BoutSides;
  redName: string;
  blueName: string;
  /** The score on the screen: the panel says what it becomes. */
  redScore: number;
  blueScore: number;
  /** Next sequence + match-clock position, as a direct card carries them. */
  nextSequence: number;
  clockTimeMs: number | null;
  bout: BoutNames;
  round: number;
  syncEngine?: SyncEngine | null | undefined;
  online: boolean;
  disabled: boolean;
  onClose: () => void;
  /** The tablet kept it: the bout screen moves its sequence on. */
  onRecorded: () => void;
  /** The server took it: the bout is read again. */
  onDone: () => void;
}

/** A closed round keeps its winner: here the words name the way out, "Decide the winner". */
const refusalWords = (failure: ApiFailure, t: ReturnType<typeof useI18n>['t']) =>
  failureCode(failure) === 'correction_changes_closed_round'
    ? t('scoring.scoreCorrection.closedRound')
    : refusalMessage(failure, t, 'scoring.corrections.actionFailed');

/** The press: through the queue while the bout is open, straight to the server once it has ended. */
function useCorrection(
  props: ScoreCorrectionPanelProps,
  corner: Corner,
  [points, setPoints]: [number, (points: number) => void],
) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(correction: NewCorrection) {
    const result = await correctEnded(props.apiUrl, correction);
    // Read again whatever the answer: with none, the server may hold it, and the score here is old.
    props.onDone();
    if (result === 'landed') {
      setPoints(0);
      setError(t('scoring.scoreCorrection.alreadySaved'));
      return;
    }
    if (!result.ok) {
      setError(refusalWords(result, t));
      return;
    }
    props.onRecorded();
    props.onClose();
  }

  async function correct() {
    const side = sideOf(props.sides, corner);
    if (side === null) return setError(t('pad.corrections.boutSideMissing'));
    const { matchId, nextSequence: sequence, clockTimeMs, bout, round } = props;
    const row = { matchId, sequence, side, points, clockTimeMs, bout, round, cardedColor: corner };
    setBusy(true);
    setError(null);
    try {
      if (props.door.open && props.door.ended) await send(row);
      else
        await keepThenSend(() => queueCorrection(row), {
          notKept: () => setError(t('scoring.corrections.actionFailed')),
          close: props.onClose,
          send: () => props.syncEngine?.sendBehind(),
          recorded: props.onRecorded,
        });
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, correct };
}

const STEP =
  'flex h-11 w-11 items-center justify-center rounded-lg border border-border text-xl font-bold hover:bg-background disabled:opacity-40';

/** Minus, the points with their sign, plus. Never past what the server takes. */
function PointStepper({
  points,
  onPoints,
}: {
  points: number;
  onPoints: (points: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        className={STEP}
        aria-label={t('scoring.scoreCorrection.fewer')}
        disabled={points <= -SCORE_CORRECTION_MAX}
        onClick={() => onPoints(points - 1)}
      >
        −
      </button>
      <span
        data-testid="correction-points"
        className="min-w-[3ch] text-center text-xl font-bold tabular-nums"
      >
        {points > 0 ? `+${points}` : points}
      </span>
      <button
        type="button"
        className={STEP}
        aria-label={t('scoring.scoreCorrection.more')}
        disabled={points >= SCORE_CORRECTION_MAX}
        onClick={() => onPoints(points + 1)}
      >
        +
      </button>
    </div>
  );
}

function CorrectionForm(props: ScoreCorrectionPanelProps) {
  const { t } = useI18n();
  const [corner, setCorner] = useState<Corner>('red');
  const [points, setPoints] = useState(0);
  const { busy, error, correct } = useCorrection(props, corner, [points, setPoints]);
  const name = corner === 'red' ? props.redName : props.blueName;
  const from = corner === 'red' ? props.redScore : props.blueScore;
  const team = sideOf(props.sides, corner)?.kind === 'team';
  return (
    <>
      <p className="mb-2 text-xs text-muted">{t('scoring.scoreCorrection.hint')}</p>
      {!props.online && (
        <p className="mb-2 text-xs text-muted">{t('scoring.scoreCorrection.offline')}</p>
      )}
      {error && (
        <p role="alert" className="mb-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex items-end gap-3">
        <label className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wide text-muted">
          {t(team ? 'scoring.forfeits.team' : 'scoring.forfeits.fighter')}
          <select
            value={corner}
            onChange={(e) => setCorner(e.target.value as Corner)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm normal-case text-foreground"
          >
            <option value="red">{props.redName}</option>
            <option value="blue">{props.blueName}</option>
          </select>
        </label>
        <PointStepper points={points} onPoints={setPoints} />
      </div>
      <p aria-live="polite" className="mt-2 text-sm font-semibold tabular-nums">
        {t('scoring.scoreCorrection.preview', { name, from, to: from + points })}
      </p>
      <button
        type="button"
        data-testid="correct-score"
        disabled={props.disabled || busy || points === 0}
        onClick={() => void correct()}
        className="mt-2 min-h-[44px] w-full rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
      >
        {t('scoring.scoreCorrection.confirm')}
      </button>
    </>
  );
}

export function ScoreCorrectionPanel(props: ScoreCorrectionPanelProps) {
  const { t } = useI18n();
  return (
    <section className="border-t border-border pt-4" data-testid="score-correction">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">
        {t('scoring.scoreCorrection.title')}
      </p>
      {props.door.open ? (
        <CorrectionForm {...props} />
      ) : (
        <p className="text-sm text-muted">{t(props.door.why)}</p>
      )}
    </section>
  );
}
