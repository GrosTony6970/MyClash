'use client';

/**
 * MatchCorrectionsDrawer — right-side slide-over containing all the
 * less-frequent match correction tools. Replaces the always-visible
 * panel that used to dominate the scoreboard middle.
 *
 * Inside:
 *   - Swap fighter color / side
 *   - Correct the score (`ScoreCorrectionPanel`), decide the winner (`WinnerDecisionPanel`)
 *   - Time adjust (+/- seconds)
 *   - Exchange edit (select-from-list + "Edit as no exchange")
 *   - RESET MATCH (text-confirmation gate, `ResetMatchZone`)
 *
 * "Clear last exchange" is NOT here — it lives inline in the centre
 * column so the operator doesn't have to open a drawer for the most
 * common correction action.
 */

import { useMemo, useState } from 'react';
import type { TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { useScoringTheme } from '../theme/ThemeProvider';
import { clockAdjustmentMs } from './clock-adjustment';
import { noExchangeRewrite } from '../lib/no-exchange-rewrite';
import { refusalMessage } from '../lib/refusal-copy';
import { buildUnifiedTimeline, exchangeOptionLabel, useDialogLayer } from '@myclash/ui';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import { sideIdOf, type BoutSides } from '../lib/bout-sides';
import type { BoutNames } from '../offline/db';
import type { SyncEngine } from '../offline/sync';
import { AskFirstDialog } from './AskFirstDialog';
import { DirectCardPanel, NO_DIRECT_CARD_DRAFT } from './DirectCardPanel';
import { ForfeitPanel } from './ForfeitPanel';
import { ScoreCorrectionPanel } from './ScoreCorrectionPanel';
import { WinnerDecisionPanel } from './WinnerDecisionPanel';
import type { CorrectionDoor } from '../lib/score-correction';
import type { ForfeitAsks } from '@myclash/types/forfeit-rules';
import { padRequest } from '../offline/drill-request';
import { voidKeptLineups } from '../offline/kept-lineups';
import { swapColoursWhenSent } from '../offline/colour-swap';
import { postCorrection } from '../lib/correction-post';
import { RESET_PHRASE } from '../lib/reset-phrase';
import { ResetMatchZone } from './ResetMatchZone';

interface MatchCorrectionsDrawerProps {
  open: boolean;
  onClose: () => void;
  matchId: string;
  apiUrl: string;
  online: boolean;
  locked: boolean;
  /** The bout waits for a Fighter: no colour swap and no direct card (`sideMissing`). */
  sideMissing: boolean;
  onDone: () => void;
  /** Display-anchored time adjust: the operator's add/subtract acts on the
   *  clock THEY see. Countdown inverts elapsed-vs-display, and a clock that
   *  ran past zero carries a hidden elapsed overshoot — the helper resolves
   *  both so "+10s at 0:00" lands the display on exactly 0:10. */
  timerMode: 'countdown' | 'countup';
  elapsedMs: number;
  limitMs: number | null;
  // Labelling context for the exchange picker — lets the drawer build the same
  // numbered timeline the centre history shows, so the `#`s match.
  redName: string;
  blueName: string;
  /** The bout's two sides, a Fighter or a team each (`sideOf`). */
  sides: BoutSides;
  config: TournamentScoringConfig;
  /**
   * The match's events, read once by `MatchView`.
   *
   * This drawer is mounted unconditionally and returns null when shut — its
   * `if (!open)` guard sits BELOW the hooks — so the two reads it used to make
   * ran on every scored hit whether or not anyone had opened it.
   */
  scoring: MatchScoringData;
  /** Forfeit is only allowed while the match is running/paused and unlocked. */
  forfeitDisabled: boolean;
  /** Next penalty sequence + match-clock position — for direct cards. */
  nextSequence: number;
  clockTimeMs: number | null;
  /** A direct card goes through the queue: the engine that sends it, the bout's
   *  names for a held row, and the bout screen's step after a queued card. */
  syncEngine?: SyncEngine | null | undefined;
  bout: BoutNames;
  /** The round open on the pad: a direct card is queued with it. */
  round: number;
  onCardQueued: () => void;
  /** "Correct the score": is it open, and the score on the screen. */
  correction: { door: CorrectionDoor; redScore: number; blueScore: number };
  /** "Decide the winner": why it is shut, or null; and was this result decided by hand? */
  decision: { shut: string | null; decided: boolean };
  /** Whether a forfeit asks "can the Fighter continue?" (ruling 76): `ForfeitPanel`'s. */
  forfeitAsks: ForfeitAsks | null | undefined;
  phaseType: string | null | undefined;
}

export function MatchCorrectionsDrawer({
  open,
  onClose,
  matchId,
  apiUrl,
  online,
  locked,
  sideMissing,
  onDone,
  timerMode,
  elapsedMs,
  limitMs,
  redName,
  blueName,
  sides,
  config,
  scoring,
  forfeitDisabled,
  nextSequence,
  clockTimeMs,
  syncEngine,
  bout,
  round,
  onCardQueued,
  correction,
  decision,
  forfeitAsks,
  phaseType,
}: MatchCorrectionsDrawerProps) {
  const { t } = useI18n();
  const { chromeScope } = useScoringTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [adjustSeconds, setAdjustSeconds] = useState(10);
  const [selectedExchangeId, setSelectedExchangeId] = useState('');

  // SERVER rows, not the merged ones: the exchange picker offers rows the
  // correction endpoints can actually act on, and a queued hit has no server id
  // to void or edit.
  const { activeExchanges, activePenalties, activeCorrections, activeProtests } = scoring;
  const { ruleSetCards } = scoring;
  const [cardDraft, setCardDraft] = useState(NO_DIRECT_CARD_DRAFT);
  // The side keys the history places each row by: a team's card names no Registration.
  const redSideId = sideIdOf(sides, 'red');
  const blueSideId = sideIdOf(sides, 'blue');

  // The same numbered timeline as the centre history; the picker only offers
  // the exchange rows (its void/edit action is exchange-only), but their `#`
  // come from the shared sequence so they line up with the centre.
  const exchangeOptions = useMemo(
    () =>
      buildUnifiedTimeline({
        exchanges: activeExchanges,
        penalties: activePenalties,
        corrections: activeCorrections,
        protests: activeProtests,
        redName,
        blueName,
        redSideId,
        blueSideId,
        t,
        config,
      }).filter((ev) => ev.kind === 'exchange'),
    [
      activeExchanges,
      activePenalties,
      activeCorrections,
      activeProtests,
      redName,
      blueName,
      redSideId,
      blueSideId,
      t,
      config,
    ],
  );

  // Effective pick: honour the operator's choice while it's still in the list,
  // else default to the most-recent exchange (timeline is newest-first).
  const effectiveExchangeId =
    selectedExchangeId && exchangeOptions.some((ev) => ev.rawId === selectedExchangeId)
      ? selectedExchangeId
      : (exchangeOptions[0]?.rawId ?? '');
  // "Edit as no exchange" was tapped. The entry is kept from the tap: the list
  // is read again after every send, and the yes must void the entry the
  // question named, not the one that is newest by then.
  const [askedRewriteId, setAskedRewriteId] = useState<string | null>(null);
  const rewritten = exchangeOptions.find((ev) => ev.rawId === askedRewriteId);

  // Escape closes the drawer, but only when no question is open over it.
  useDialogLayer(open, onClose);

  const disabled = busy || !online || locked;

  /** `afterOk`: the tablet's own step after a 2xx, before the bout is read again (ruling 1203). */
  async function post(
    path: string,
    body: Record<string, unknown> = {},
    afterOk?: () => Promise<void>,
  ) {
    setBusy(true);
    setError(null);
    const send = () => padRequest(apiUrl, path, { method: 'POST', body });
    const result = await postCorrection(send, afterOk, onDone);
    setBusy(false);
    if (result.ok) return true;
    const refusal = refusalMessage(result, t, 'scoring.corrections.actionFailed');
    if (refusal) setError(refusal);
    return false;
  }

  /** The server moves each hit it holds with its Fighter: one still on the tablet would not follow. */
  async function swapColours() {
    // Before the first wait: a second tap would swap back.
    setBusy(true);
    setError(null);
    const send = () => post(`/api/v1/matches/${matchId}/swap-fighter-color`);
    try {
      const answer = await swapColoursWhenSent(matchId, send);
      if (answer === 'waits') setError(t('scoring.corrections.swapWaitsForHits'));
    } catch {
      setError(t('scoring.corrections.actionFailed'));
    }
    setBusy(false);
  }

  async function editAsNoExchange(exchangeId: string) {
    setBusy(true);
    setError(null);
    const result = await padRequest(apiUrl, `/api/v1/exchanges/${exchangeId}/edit`, {
      method: 'PATCH',
      body: noExchangeRewrite(reason || t('scoring.corrections.defaultReason')),
    });
    setBusy(false);
    if (result.ok) {
      onDone();
      return;
    }
    const refusal = refusalMessage(result, t, 'scoring.corrections.actionFailed');
    if (refusal) setError(refusal);
  }

  if (!open) return null;

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- backdrop click-to-dismiss is a mouse convenience; keyboard close is the header button.
    <div className="fixed inset-0 z-sidebar flex justify-end bg-black/50" onClick={onClose}>
      {/* Own data-theme — part of the app's chrome (see MatchHeader). Tokens
          inherit from <body>, so the drawer needs its own scope or every
          semantic class here resolves to the pad's surface. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events -- stopPropagation keeps a click inside the drawer from closing it; not an interactive control. */}
      <aside
        data-theme={chromeScope}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-surface text-foreground shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-surface px-4 py-3">
          <h2 className="text-base font-bold uppercase tracking-wide">
            {t('scoring.lice.matchActions')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border px-2 py-1 text-sm font-bold hover:bg-background"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-4 p-4">
          {!online && (
            <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {t('scoring.corrections.onlineOnly')}
            </p>
          )}
          {locked && (
            <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
              {t('scoring.corrections.locked')}
            </p>
          )}
          {error && (
            <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          {/* Swap controls */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={disabled || sideMissing}
              onClick={() => void swapColours()}
              className="rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
            >
              {t('scoring.corrections.swapColor')}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => void post(`/api/v1/matches/${matchId}/swap-fighter-side`)}
              className="rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
            >
              {t('scoring.corrections.swapSide')}
            </button>
          </div>

          {/* Correct the score: live with no connection while the bout is open. */}
          <ScoreCorrectionPanel
            {...correction}
            apiUrl={apiUrl}
            matchId={matchId}
            sides={sides}
            redName={redName}
            blueName={blueName}
            nextSequence={nextSequence}
            clockTimeMs={clockTimeMs}
            bout={bout}
            round={round}
            syncEngine={syncEngine}
            online={online}
            disabled={busy || locked || sideMissing}
            onClose={onClose}
            onRecorded={onCardQueued}
            onDone={onDone}
          />

          <WinnerDecisionPanel
            apiUrl={apiUrl}
            matchId={matchId}
            shut={decision.shut}
            sides={sides}
            redName={redName}
            blueName={blueName}
            redScore={correction.redScore}
            blueScore={correction.blueScore}
            syncEngine={syncEngine}
            disabled={busy || locked || sideMissing}
            onClose={onClose}
            onDone={onDone}
          />

          {/* Time adjust */}
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">
              {t('scoring.corrections.adjustSeconds')}
            </p>
            <div className="grid grid-cols-[1fr_auto_auto] gap-2">
              <input
                type="number"
                min={1}
                value={adjustSeconds}
                onChange={(e) => setAdjustSeconds(parseInt(e.target.value, 10) || 1)}
                className="rounded-lg border border-border px-3 py-2 text-sm"
                aria-label={t('scoring.corrections.adjustSeconds')}
              />
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void post(`/api/v1/matches/${matchId}/clock/adjust`, {
                    adjustmentMs: clockAdjustmentMs({
                      timerMode,
                      direction: 'add',
                      seconds: adjustSeconds,
                      elapsedMs,
                      limitMs,
                    }),
                    reason: reason || t('scoring.corrections.defaultReason'),
                  })
                }
                className="rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
              >
                {t('scoring.corrections.addTime')}
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void post(`/api/v1/matches/${matchId}/clock/adjust`, {
                    adjustmentMs: clockAdjustmentMs({
                      timerMode,
                      direction: 'subtract',
                      seconds: adjustSeconds,
                      elapsedMs,
                      limitMs,
                    }),
                    reason: reason || t('scoring.corrections.defaultReason'),
                  })
                }
                className="rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
              >
                {t('scoring.corrections.subtractTime')}
              </button>
            </div>
          </div>

          {/* Exchange editor */}
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">
              {t('scoring.corrections.selectExchange')}
            </p>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <select
                value={effectiveExchangeId}
                onChange={(e) => setSelectedExchangeId(e.target.value)}
                aria-label={t('scoring.corrections.selectExchange')}
                className="rounded-lg border border-border px-3 py-2 text-sm"
              >
                <option value="">{t('scoring.corrections.selectExchange')}</option>
                {exchangeOptions.map((ev) => (
                  <option key={ev.id} value={ev.rawId}>
                    {exchangeOptionLabel(ev)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={disabled || !effectiveExchangeId}
                onClick={() => setAskedRewriteId(effectiveExchangeId)}
                className="min-h-[44px] rounded-lg border border-border px-3 py-2 text-sm font-bold hover:bg-background disabled:opacity-40"
              >
                {t('scoring.corrections.editAsNoExchange')}
              </button>
            </div>
            {/* One tap voided a scored hit: the pad names the entry and asks. */}
            <AskFirstDialog
              open={rewritten !== undefined}
              onClose={() => setAskedRewriteId(null)}
              onConfirm={() => {
                setAskedRewriteId(null);
                if (rewritten) void editAsNoExchange(rewritten.rawId);
              }}
              title={t('scoring.corrections.rewriteConfirmTitle')}
              message={t('scoring.corrections.rewriteConfirmBody', {
                entry: rewritten ? exchangeOptionLabel(rewritten) : '',
              })}
              confirmLabel={t('scoring.corrections.editAsNoExchange')}
            />
          </div>

          {/* Correction reason */}
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('scoring.corrections.reason')}
            aria-label={t('scoring.corrections.reason')}
            className="rounded-lg border border-border px-3 py-2 text-sm"
          />

          {/* Forfeit — consolidated here (no longer a bottom panel). */}
          <div className="border-t border-border pt-4">
            <ForfeitPanel
              matchId={matchId}
              apiUrl={apiUrl}
              sides={sides}
              redName={redName}
              blueName={blueName}
              disabled={forfeitDisabled}
              onForfeitRecorded={onDone}
              forfeitAsks={forfeitAsks}
              phaseType={phaseType}
            />
          </div>

          {/* Direct card: through the queue, so live with no connection too. */}
          <DirectCardPanel
            draft={cardDraft}
            onDraft={setCardDraft}
            matchId={matchId}
            sides={sides}
            redName={redName}
            blueName={blueName}
            ruleSetCards={ruleSetCards}
            nextSequence={nextSequence}
            clockTimeMs={clockTimeMs}
            bout={bout}
            round={round}
            syncEngine={syncEngine}
            online={online}
            disabled={busy || locked || sideMissing}
            onClose={onClose}
            onRecorded={onCardQueued}
          />

          {/* Danger zone */}
          <ResetMatchZone
            disabled={disabled}
            decided={decision.decided}
            onReset={() =>
              post(
                `/api/v1/matches/${matchId}/reset`,
                {
                  confirmation: RESET_PHRASE,
                  reason: reason || t('scoring.corrections.defaultReason'),
                },
                () => voidKeptLineups(matchId),
              )
            }
          />
        </div>
      </aside>
    </div>
  );
}
