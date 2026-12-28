'use client';

import { ScoreNumeral, TeamChip, sideColorsFor, statusLabelKey } from '@myclash/ui';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { resolveMatchWinner } from '@myclash/types';
import { liveBoardOf, scoreIdentityOf } from '@myclash/types/screen-board';
import { onPisteOf, type LineupRow } from '@myclash/types/lineups';
import { onPisteLabel } from '@myclash/ui/on-piste';
import { summaryPlanOf, type MatchRow, type MatchSummary } from './match-row';
import { SeriesBreak, SeriesCounter } from './series-lines';
import { SideLabel, teamHref } from './side-label';

/** The board of the bout's public page: the two scores, the two sides, the winner and the times. */
export function ScoreBoard({
  match,
  summary,
  lineups,
  eventSlug,
  armed,
}: {
  match: MatchRow;
  summary: MatchSummary;
  lineups: LineupRow[];
  eventSlug: string;
  /** The page's first read has landed: a score that changes ticks. */
  armed: boolean;
}) {
  const { t, locale } = useI18n();
  // Who is on for a team side (slice 2b, call 10). Nothing on a Fighter's side, nor before the
  // team's first line-up: a hidden bout read by a viewer who may not see it reads no line-up.
  // Nothing once the bout is completed or voided either: nobody is on the piste then.
  const ended = match.status === 'completed' || match.status === 'voided';
  const onPiste = (teamId: string | null) => {
    const on = teamId && !ended ? onPisteOf(lineups, teamId) : null;
    return on && t('scoring.onPiste.line', { who: onPisteLabel(on, t) });
  };
  // The organiser's configured side colours, not a generic red/blue: a
  // tournament run white-vs-black must read white-vs-black here too, exactly as
  // it already does on the pad and the projector. `legibleOn` keeps the white
  // and black tokens from vanishing into this light page.
  const colors = sideColorsFor(summary.scoringConfig, 'light');

  // By side key: a team bout's winner is its team, and a forfeit can win on the lower score.
  const winner = resolveMatchWinner({
    status: match.status,
    winnerSideId: match.winnerSideId,
    redSideId: match.redSideId,
    blueSideId: match.blueSideId,
  });
  const winnerName = winner === 'red' ? summary.redName : winner === 'blue' ? summary.blueName : '';
  const winnerColour =
    winner === 'red' ? summary.redColour : winner === 'blue' ? summary.blueColour : null;
  // The bout's code (`LSW-P4-M1`), never its stored label (`L1-PD-M01`): the
  // stored one is an internal sort key a visitor cannot read. Empty when the
  // summary could not be read, and then no line is drawn.
  const label = summary.roundCode;
  // The main board is a live surface (call 44): a running duel bout shows its open duel's points
  // (the pill above says which duel), a completed one its duels won. Any other bout: its score.
  const plan = summaryPlanOf(summary);
  const board = liveBoardOf({ ...match, duels: plan.duels, duelCount: plan.rounds });
  const scoreIdentity = scoreIdentityOf(match.id, board);

  // Score emphasis: when there's a winner, the loser's score drops to the muted ink and the
  // winner keeps the side colour; otherwise both keep it. The loser was the side colour at 40%,
  // 1.8:1 to 2.6:1 (known-deviations D29).
  const isLoser = (side: 'red' | 'blue') => !!winner && winner !== side;
  const scoreClass = (side: 'red' | 'blue') => {
    if (!winner) return '';
    return winner === side ? 'font-black' : 'text-muted';
  };
  const scoreStyle = (side: 'red' | 'blue') => ({
    color: side === 'red' ? colors.red : colors.blue,
  });
  const bigScoreStyle = (side: 'red' | 'blue') => (isLoser(side) ? undefined : scoreStyle(side));

  const fmtTime = (iso: string | null) =>
    formatInZone(
      iso,
      summary.eventTimezone,
      { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
      localeToBcp47(locale),
    );

  return (
    <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
      {label && (
        <p className="mb-3 text-center text-xs font-medium tracking-widest text-muted uppercase">
          {label}
        </p>
      )}

      <SeriesCounter match={match} summary={summary} colors={colors} />

      <div className="flex items-start justify-between gap-4">
        {/* Red side */}
        <div className="flex flex-1 flex-col items-center gap-1 text-center">
          <ScoreNumeral
            value={board.red}
            identity={scoreIdentity}
            armed={armed}
            className={`text-6xl font-bold tabular-nums ${scoreClass('red')}`}
            style={bigScoreStyle('red')}
          />
          <SideLabel
            name={summary.redName || t('scoring.liveMatch.red')}
            href={teamHref(eventSlug, summary, 'red')}
            club={summary.redClub}
            colour={summary.redColour}
            logoUrl={summary.redLogoUrl}
            onPiste={onPiste(match.redTeamId)}
          />
        </div>

        {/* Divider */}
        <span className="mt-8 text-3xl font-light text-muted">–</span>

        {/* Blue side */}
        <div className="flex flex-1 flex-col items-center gap-1 text-center">
          <ScoreNumeral
            value={board.blue}
            identity={scoreIdentity}
            armed={armed}
            className={`text-6xl font-bold tabular-nums ${scoreClass('blue')}`}
            style={bigScoreStyle('blue')}
          />
          <SideLabel
            name={summary.blueName || t('scoring.liveMatch.blue')}
            href={teamHref(eventSlug, summary, 'blue')}
            club={summary.blueClub}
            colour={summary.blueColour}
            logoUrl={summary.blueLogoUrl}
            onPiste={onPiste(match.blueTeamId)}
          />
        </div>
      </div>

      {/* Meta: winner, start/end, referee, status */}
      <div className="mt-5 flex flex-col items-center gap-1 border-t border-border pt-4 text-center">
        <SeriesBreak match={match} summary={summary} />
        {winnerName && (
          <p className="text-lg font-black text-foreground">
            🏆 <TeamChip colour={winnerColour} />
            {winnerName}
          </p>
        )}
        {(match.startedAt || match.endedAt) && (
          <p className="text-xs text-muted">
            {match.startedAt && `${t('scoring.liveMatch.started')} ${fmtTime(match.startedAt)}`}
            {match.startedAt && match.endedAt && ' · '}
            {match.endedAt && `${t('scoring.liveMatch.ended')} ${fmtTime(match.endedAt)}`}
          </p>
        )}
        {summary.referees.length > 0 && (
          <p className="text-xs text-muted">
            {t('scoring.liveMatch.referee')}: {summary.referees.join(', ')}
          </p>
        )}
        <span className="mt-1 text-xs font-semibold uppercase tracking-wide text-muted">
          {t(statusLabelKey('match', match.status))}
        </span>
      </div>
    </div>
  );
}
