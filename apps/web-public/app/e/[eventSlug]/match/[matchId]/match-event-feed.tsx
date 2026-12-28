'use client';

import { useMemo } from 'react';
import { BoutFlowChart, MatchTimeline, buildUnifiedTimeline } from '@myclash/ui';
import { DEFAULT_MATCH_FORMAT_CONFIG, DEFAULT_SCORING_CONFIG, runsRounds } from '@myclash/types';
import { inTheirPlace } from '@myclash/types/corrected-hits';
import { useI18n } from '@myclash/next-i18n/client';
import {
  summaryPlanOf,
  type ExchangeRow,
  type MatchPenaltyRow,
  type MatchProtest,
  type MatchRow,
  type MatchSummary,
} from './match-row';
import { RoundChoice } from './round-choice';
import { useBoutLine } from './use-bout-line';

/** The bout's momentum chart and its history, under the scoreboard of the public match page. */
export function MatchEventFeed({
  exchanges,
  penalties,
  protests,
  match,
  summary,
  redName,
  blueName,
  armed,
}: {
  exchanges: ExchangeRow[];
  penalties: MatchPenaltyRow[];
  protests: MatchProtest[];
  match: MatchRow;
  summary: MatchSummary;
  redName: string;
  blueName: string;
  /** The page's first read has landed: a row that comes after it enters. */
  armed: boolean;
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
    [placed, penalties, protests, redName, blueName, match.redSideId, match.blueSideId, config, t],
  );

  // The same rows read as momentum. No pause markers: they need the clock
  // endpoint, which this page does not fetch (and which is not yet @Public).
  const rows = useMemo(
    () => ({
      ...match,
      exchanges: placed,
      penalties,
      matchFormat: summary.matchFormat ?? DEFAULT_MATCH_FORMAT_CONFIG,
      phaseType: summary.phaseType,
      // The page's one plan: a bout of one duel runs its duels as rounds too (call 30).
      roundsRun: runsRounds(summaryPlanOf(summary)),
    }),
    [placed, penalties, match, summary],
  );
  const shown = useBoutLine(rows, match.status === 'completed');

  // Exchange-scoped ON PURPOSE: the string says "voided exchanges", so folding
  // voided cards into the same number would misreport them as exchanges.
  const voidedExchanges = exchanges.filter((e) => e.voided).length;
  const header = t('scoring.lice.eventsHeader');

  return (
    <div className="mt-4">
      <RoundChoice {...shown} summary={summary} />
      <BoutFlowChart
        series={shown.line}
        config={config}
        redName={redName}
        blueName={blueName}
        redColour={summary.redColour}
        blueColour={summary.blueColour}
        surface="light"
        scale="page"
        highlightNumber={shown.highlight}
        onHighlightChange={shown.setHighlight}
        t={t}
        className="mb-4"
      />

      <h2 className="mb-2 text-sm font-semibold tracking-wide text-muted uppercase">{header}</h2>

      <MatchTimeline
        events={events}
        identity={match.id}
        armed={armed}
        scale="page"
        emptyLabel={t('scoring.liveMatch.noExchanges')}
        ariaLabel={header}
        highlightNumber={shown.highlight}
        onHighlightChange={shown.setHighlight}
        onPick={shown.pick}
        redColour={summary.redColour}
        blueColour={summary.blueColour}
        t={t}
      />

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
