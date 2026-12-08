'use client';

import { DuelPill } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { runsRounds } from '@myclash/types';
import { liveBoardOf } from '@myclash/types/screen-board';
import { summaryPlanOf, type MatchRow, type MatchSummary } from './match-row';

/**
 * The series lines of the bout page's board (slice 6 plan, call 30 and correction 12): both ask the
 * page's one plan (`summaryPlanOf`) whether the bout runs rounds, never `bestOf > 1`, so a bout of
 * one duel has them too. In this route's chunk.
 */

type Colors = { red: string; blue: string };

const COUNTER = 'mb-3 text-center text-xs font-bold tracking-wide text-info';

/**
 * Above the board. A best-of bout: "Round 2/3 · Rounds 1–0", as before. A running duel bout: the one
 * duel pill, "Duel 2 of 3 · 1–0", the hall TV's (call 44); none once it is over, when the board says
 * the duels won.
 */
export function SeriesCounter({
  match,
  summary,
  colors,
}: {
  match: MatchRow;
  summary: MatchSummary;
  colors: Colors;
}) {
  const { t } = useI18n();
  const plan = summaryPlanOf(summary);
  if (!runsRounds(plan)) return null;
  if (plan.duels) {
    const { pill } = liveBoardOf({
      redScore: match.redScore,
      blueScore: match.blueScore,
      redRoundWins: match.redRoundWins,
      blueRoundWins: match.blueRoundWins,
      duels: true,
      status: match.status,
      currentRound: match.currentRound,
      duelCount: plan.rounds,
    });
    if (!pill) return null;
    return (
      <p className={COUNTER}>
        <DuelPill
          pill={pill}
          t={t}
          redColor={colors.red}
          blueColor={colors.blue}
          paused={match.awaitingRoundAdvance}
        />
      </p>
    );
  }
  return (
    <p className={COUNTER}>
      {t('scoring.rounds.counter', {
        current: String(match.currentRound),
        total: String(summary.bestOf),
      })}
      {' · '}
      {t('scoring.rounds.seriesTally')}{' '}
      <span style={{ color: colors.red }}>{match.redRoundWins}</span>
      <span className="text-muted">–</span>
      <span style={{ color: colors.blue }}>{match.blueRoundWins}</span>
    </p>
  );
}

/**
 * Under the board, at a break: "Round 1 complete"; between two duels, "Duel 1: Lyon" or "Duel 1:
 * drawn", from the closed duel's snapshot. A break whose snapshot the row does not hold says
 * nothing: a winner guessed would be a lie.
 */
export function SeriesBreak({ match, summary }: { match: MatchRow; summary: MatchSummary }) {
  const { t } = useI18n();
  const plan = summaryPlanOf(summary);
  if (!runsRounds(plan) || !match.awaitingRoundAdvance) return null;
  const at = { round: String(match.currentRound) };
  if (!plan.duels) {
    return <p className="text-sm font-bold text-info">{t('scoring.rounds.roundComplete', at)}</p>;
  }
  const closed = match.roundsJson?.find((round) => round.round === match.currentRound);
  if (!closed) return null;
  const team =
    closed.winnerColor === 'red'
      ? summary.redName || t('scoring.liveMatch.red')
      : summary.blueName || t('scoring.liveMatch.blue');
  return (
    <p className="text-sm font-bold text-info">
      {closed.winnerColor
        ? t('scoring.rounds.duelComplete', { ...at, team })
        : t('scoring.rounds.duelDrawn', at)}
    </p>
  );
}
