'use client';

/**
 * WinnerDecisionPanel — "red wins", said by the head referee (rulings 2055, 2056), from Match
 * actions. The score stays as it stands, the reason is required, and the pad asks before it sends.
 * `lib/winner-decision.ts` says when it is open and what must be sent before it.
 */

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { sideOf, type BoutSides } from '../lib/bout-sides';
import { refusalMessage } from '../lib/refusal-copy';
import { decideWhenSent, decisionBody } from '../lib/winner-decision';
import { padRequest } from '../offline/drill-request';
import type { SyncEngine } from '../offline/sync';
import { AskFirstDialog } from './AskFirstDialog';

type Corner = 'red' | 'blue';
const OTHER = { red: 'blue', blue: 'red' } as const;
const REASON_MAX_LENGTH = 500;

export interface WinnerDecisionPanelProps {
  apiUrl: string;
  matchId: string;
  /** Why it is shut, as a key of the words (`decisionShut`); null when it is open. */
  shut: string | null;
  sides: BoutSides;
  redName: string;
  blueName: string;
  /** The score on the screen: the pad says that it stays. */
  redScore: number;
  blueScore: number;
  syncEngine?: SyncEngine | null | undefined;
  disabled: boolean;
  onClose: () => void;
  /** The server took it: the bout is read again. */
  onDone: () => void;
}

function useDecision(props: WinnerDecisionPanelProps, winner: Corner, reason: string) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide() {
    const loser = sideOf(props.sides, OTHER[winner]);
    if (loser === null) return setError(t('pad.corrections.boutSideMissing'));
    setBusy(true);
    setError(null);
    try {
      const answer = await decideWhenSent(props.matchId, props.syncEngine, () =>
        padRequest(props.apiUrl, `/api/v1/matches/${props.matchId}/forfeit`, {
          method: 'POST',
          body: decisionBody(loser, reason),
        }),
      );
      if (answer === 'waits') return setError(t('scoring.decision.entriesWait'));
      // Read again on a refusal too, and with no answer: the bout on the screen is old.
      props.onDone();
      if (!answer.ok) return setError(refusalMessage(answer, t, 'scoring.decision.failed'));
      props.onClose();
    } catch {
      setError(t('scoring.decision.failed'));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, decide };
}

/** Who wins, and why. */
function DecisionFields({
  redName,
  blueName,
  winner,
  setWinner,
  reason,
  setReason,
}: Pick<WinnerDecisionPanelProps, 'redName' | 'blueName'> & {
  winner: Corner;
  setWinner: (winner: Corner) => void;
  reason: string;
  setReason: (reason: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-semibold uppercase tracking-wide text-muted">
        {t('scoring.decision.winner')}
        <select
          value={winner}
          onChange={(e) => setWinner(e.target.value as Corner)}
          className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm normal-case text-foreground"
        >
          <option value="red">{redName}</option>
          <option value="blue">{blueName}</option>
        </select>
      </label>
      <label className="text-xs font-semibold uppercase tracking-wide text-muted">
        {t('scoring.decision.reason')}
        <input
          value={reason}
          maxLength={REASON_MAX_LENGTH}
          onChange={(e) => setReason(e.target.value)}
          className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm normal-case text-foreground"
        />
      </label>
    </div>
  );
}

function DecisionForm(props: WinnerDecisionPanelProps) {
  const { t } = useI18n();
  const [winner, setWinner] = useState<Corner>('red');
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const { busy, error, decide } = useDecision(props, winner, reason);
  const name = winner === 'red' ? props.redName : props.blueName;
  const { redScore: red, blueScore: blue } = props;
  const label = t('scoring.decision.confirm', { name });
  return (
    <>
      <p className="mb-2 text-xs text-muted">{t('scoring.decision.hint', { red, blue })}</p>
      {error && (
        <p role="alert" className="mb-2 text-xs text-danger">
          {error}
        </p>
      )}
      <DecisionFields {...props} {...{ winner, setWinner, reason, setReason }} />
      <button
        type="button"
        data-testid="decide-winner"
        disabled={props.disabled || busy || reason.trim() === ''}
        onClick={() => setAsking(true)}
        className="mt-2 min-h-[44px] w-full rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
      >
        {label}
      </button>
      <AskFirstDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void decide();
        }}
        title={t('scoring.decision.askTitle')}
        message={t('scoring.decision.askBody', { name, red, blue })}
        confirmLabel={label}
      />
    </>
  );
}

export function WinnerDecisionPanel(props: WinnerDecisionPanelProps) {
  const { t } = useI18n();
  return (
    <section className="border-t border-border pt-4" data-testid="winner-decision">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">
        {t('scoring.decision.title')}
      </p>
      {props.shut === null ? (
        <DecisionForm {...props} />
      ) : (
        <p className="text-sm text-muted">{t(props.shut)}</p>
      )}
    </section>
  );
}
