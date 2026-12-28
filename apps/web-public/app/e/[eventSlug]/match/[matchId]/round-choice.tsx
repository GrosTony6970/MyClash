'use client';

import { SegmentedTabs } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { FoughtRound } from '@/lib/replay/bout-rounds';
import { summaryPlanOf, type MatchSummary } from './match-row';

/**
 * One button for each round of a finished bout (ruling 1967): which line is drawn. A series of duels
 * names them as the list of its duels does (`duel-list.tsx`): "1", "2", "Extra duel". Nothing on a bout
 * of one round, nor on one that is not finished: it holds no list of rounds.
 */
export function RoundChoice({
  rounds,
  chosen,
  choose,
  summary,
}: {
  rounds: readonly FoughtRound[];
  chosen: FoughtRound | undefined;
  choose: (round: number) => void;
  summary: MatchSummary;
}) {
  const { t } = useI18n();
  if (!chosen || rounds.length < 2) return null;
  const { duels, rounds: regular } = summaryPlanOf(summary);
  return (
    <>
      <SegmentedTabs
        aria-label={t(duels ? 'scoring.rounds.duelsTally' : 'scoring.rounds.seriesTally')}
        tabs={rounds.map(({ round }) => ({
          value: String(round),
          label: duels && round > regular ? t('scoring.rounds.extraDuel') : round,
        }))}
        value={String(chosen.round)}
        onChange={(value) => choose(Number(value))}
        className="mb-2"
      />
      {/* A round with no hit has no line, a duel lost and never fought: the buttons must not stand over nothing. */}
      {chosen.series.points.length < 2 && (
        <p className="mb-4 text-center text-sm text-muted">{t('scoring.liveMatch.noExchanges')}</p>
      )}
    </>
  );
}
