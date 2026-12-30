'use client';

import { useMemo, useRef, type ReactNode } from 'react';
import { BoutFlowChart, MatchTimeline, buildUnifiedTimeline } from '@myclash/ui';
import { DEFAULT_MATCH_FORMAT_CONFIG, DEFAULT_SCORING_CONFIG, runsRounds } from '@myclash/types';
import { inTheirPlace } from '@myclash/types/corrected-hits';
import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/me/ReadFailed';
import {
  summaryPlanOf,
  type ExchangeRow,
  type MatchPenaltyRow,
  type MatchProtest,
  type MatchScoreCorrection,
  type MatchRow,
  type MatchSummary,
} from './match-row';
import type { ReplayControls } from './finished-bout';
import { LatePart } from './late-part';
import { RoundChoice } from './round-choice';
import { useBoutLine } from './use-bout-line';
import type { PageReplay } from './use-shown-step';

/** The sentence under the line has the height of two of its lines: the buttons under it stand still. */
const STILL = '[&>p:last-child]:min-h-8';

/** The bout's momentum chart and its history, under the scoreboard of the public match page. */
export function MatchEventFeed({
  exchanges,
  penalties,
  corrections,
  unread,
  onRetry,
  protests,
  match,
  summary,
  redName,
  blueName,
  armed,
  replay,
  children,
}: {
  exchanges: ExchangeRow[];
  penalties: MatchPenaltyRow[];
  corrections: MatchScoreCorrection[];
  /** The hits, or the cards and the score corrections, were never read: said with a Retry. Without the hits there is no history. */
  unread: { hits: boolean; cards: boolean };
  onRetry: () => void;
  protests: MatchProtest[];
  match: MatchRow;
  summary: MatchSummary;
  redName: string;
  blueName: string;
  /** The page's first read has landed: a row that comes after it enters. */
  armed: boolean;
  replay: PageReplay;
  /**
   * What stands under the line and its buttons, over the list: "who scored" (ruling 1983). Between the board and the
   * line it took the big score off a phone's screen while the bout played again.
   */
  children: ReactNode;
}) {
  const { t } = useI18n();
  // The tournament's own config now reaches this page (via /summary), so the
  // timeline paints the operator's side colours like every other surface.
  const config = summary.scoringConfig ?? DEFAULT_SCORING_CONFIG;

  // A corrected hit stands where the first one stood (ruling 1970), for the list and the line alike.
  const placed = useMemo(
    () =>
      inTheirPlace(exchanges, ({ occurredAt, sequence, clockTimeMs }) => ({
        occurredAt,
        sequence,
        clockTimeMs,
      })),
    [exchanges],
  );

  // The same builder the referee pad and the TV display use, so a spectator's
  // "#6" is the operator's "#6", except on a bout with a corrected hit: exchanges
  // and cards in ONE contiguous 1..N sequence, newest first. Voided rows are
  // dropped by the builder; they are still counted below so the page keeps
  // disclosing that they existed.
  const events = useMemo(
    () =>
      buildUnifiedTimeline({
        exchanges: placed,
        penalties,
        corrections,
        // History rows only: this page keeps no protest counter.
        protests,
        redName,
        blueName,
        // Side keys: a team card or protest names its team, and is placed on that team's side.
        redSideId: match.redSideId,
        blueSideId: match.blueSideId,
        t,
        config,
      }),
    [
      placed,
      penalties,
      corrections,
      protests,
      redName,
      blueName,
      match.redSideId,
      match.blueSideId,
      config,
      t,
    ],
  );

  // The same rows read as momentum. No pause markers: they need the clock's
  // route, which is public (`GET matches/:id/clock`), but this page does not read it.
  const rows = useMemo(
    () => ({
      ...match,
      exchanges: placed,
      penalties,
      corrections,
      matchFormat: summary.matchFormat ?? DEFAULT_MATCH_FORMAT_CONFIG,
      phaseType: summary.phaseType,
      // The page's one plan: a bout of one duel runs its duels as rounds too (call 30).
      roundsRun: runsRounds(summaryPlanOf(summary)),
    }),
    [placed, penalties, corrections, match, summary],
  );
  const { shown, quiet, contentKey, onShow } = replay;
  const controls = useRef<ReplayControls>(null);
  const line = useBoutLine(rows, match.status === 'completed', shown, (at) =>
    controls.current?.jumpTo(at),
  );

  // Exchange-scoped ON PURPOSE: the string says "voided exchanges", so folding
  // voided cards into the same number would misreport them as exchanges.
  const voidedExchanges = exchanges.filter((e) => e.voided).length;
  const header = t('scoring.lice.eventsHeader');

  return (
    <div className="mt-4">
      {!unread.hits && (
        <>
          <RoundChoice
            rounds={line.rounds}
            chosen={line.chosen}
            choose={line.choose}
            won={shown?.wins ?? [match.redRoundWins, match.blueRoundWins]}
            summary={summary}
          />
          <BoutFlowChart
            series={line.line}
            config={config}
            redName={redName}
            blueName={blueName}
            redColour={summary.redColour}
            blueColour={summary.blueColour}
            surface="light"
            scale="page"
            highlightNumber={line.highlight}
            onHighlightChange={line.setHighlight}
            onPick={line.pick}
            drawnUpTo={shown?.number}
            quiet={quiet}
            t={t}
            className={contentKey === null ? 'mb-4' : `mb-4 ${STILL}`}
          />
          {/* Without its cards a bout has another line and another story: nothing is played or sent. */}
          {!unread.cards && (contentKey !== null || line.empty) && (
            <LatePart
              match={match}
              summary={summary}
              rounds={line.rounds}
              empty={line.empty}
              redName={redName}
              blueName={blueName}
              contentKey={contentKey}
              onShow={onShow}
              controls={controls}
            />
          )}
        </>
      )}

      {children}

      <h2 className="mb-2 text-sm font-semibold tracking-wide text-muted uppercase">{header}</h2>

      {(unread.hits || unread.cards) && (
        <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={onRetry} />
      )}
      {!unread.hits && (
        <MatchTimeline
          events={events}
          identity={match.id}
          armed={armed}
          scale="page"
          emptyLabel={t('scoring.liveMatch.noExchanges')}
          ariaLabel={header}
          highlightNumber={line.highlight}
          onHighlightChange={line.setHighlight}
          onPick={line.pick}
          redColour={summary.redColour}
          blueColour={summary.blueColour}
          t={t}
        />
      )}

      {voidedExchanges > 0 && (
        <p className="mt-3 text-center text-xs text-muted">
          {t('scoring.liveMatch.voidedHidden', {
            count: String(voidedExchanges),
            plural: voidedExchanges > 1 ? 's' : '',
          })}
        </p>
      )}
    </div>
  );
}
