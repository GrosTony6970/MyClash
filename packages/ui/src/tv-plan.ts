/**
 * The hall TV's plan of a bout, and its board (slice 6 plan, calls 30 and 44): one owner of how the
 * TV maps its display payload onto `boutPlanOf` and `liveBoardOf`. The header's pill, the board's
 * two numbers, the chart's round and every team line ask here; none derives a plan another way.
 *
 * A root module, not in the barrel: `TVScoreboard` reaches it, so it ships with the root to every
 * page; the team lines (`@myclash/ui/team-show`) import it from the root's side, which the build's
 * scan allows (it forbids only the root reaching the lines).
 */
import { boutPlanOf, type SeriesPlan } from '@myclash/types';
import { liveBoardOf, type LiveBoard } from '@myclash/types/screen-board';
import type { DisplayMatch } from './types/match-events';

/**
 * The bout's plan from its own payload: the copy's format, its phase and its label, and the
 * best-of count the server resolved (`bestOf`, the duel count on a duel bout). Every field mapped
 * by name, so a Final is never read as the bracket.
 */
export function tvPlanOf(
  match: Pick<DisplayMatch, 'bestOf' | 'phaseType' | 'matchNumberLabel' | 'matchFormat'>,
): SeriesPlan {
  return boutPlanOf(
    {
      bestOf: match.bestOf ?? null,
      phaseType: match.phaseType ?? null,
      matchNumberLabel: match.matchNumberLabel,
    },
    match.matchFormat,
  );
}

/**
 * What the board shows (call 44): a running duel bout, its running duel's points and the pill
 * "Duel N of M · a–b" (M the plan's count); a finished one, its duels won; any other bout, its
 * scores.
 */
export function tvBoardOf(match: DisplayMatch): LiveBoard {
  const plan = tvPlanOf(match);
  return liveBoardOf({
    redScore: match.redScore,
    blueScore: match.blueScore,
    redRoundWins: match.redRoundWins,
    blueRoundWins: match.blueRoundWins,
    duels: plan.duels,
    status: match.status,
    currentRound: match.currentRound ?? null,
    duelCount: plan.rounds,
  });
}
