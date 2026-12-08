/**
 * A bout read again with no summary keeps the phase it was read with (closing review 6b, 1a M1).
 * The summary is the only source of the phase, and a bout's phase never changes, so an answer
 * whose summary did not land keeps the held one, as it keeps the held members and the "Blind
 * line-up" switch. Without it the pad's plan falls to call 45's "no phase" (every duel of the
 * largest count, no extra duel) on a bout it had read whole.
 *
 * Lyon (red) meets Paris (blue): 3 duels in the Pools, 4 in the bracket (`DUELS`).
 */
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { padSeries } from '../offline/pad-series';
import { DUELS, duelBout, wonOnTablet } from '../offline/pad-series.duels.fixtures';
import { boutOf, nextShown, withHeldRules, type BoutRow, type BoutSummary } from './bout-read';

const row = (id: string, label: string): BoutRow => ({
  id,
  match_number_label: label,
  status: 'running',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  locked_at: null,
  lice_id: 'lice-1',
  end_reason: null,
  current_round: 1,
  red_round_wins: 0,
  blue_round_wins: 0,
  rounds_json: null,
  awaiting_round_advance: false,
});

const summary = (phaseType: BoutSummary['phaseType'], bestOf: number): BoutSummary => ({
  roundCode: 'R',
  redName: 'Lyon',
  blueName: 'Paris',
  weapon: 'longsword',
  tournamentId: 'tournament-1',
  phaseType,
  bestOf,
});

/** The screen's bout after a first read with the summary, then a read whose summary failed. */
function readAgainWithNoSummary(id: string, label: string, first: BoutSummary): MatchInfo {
  const now = { match: boutOf(row(id, label), first), readAt: null, rulesChanged: false };
  return nextShown(now, boutOf(row(id, label), null), undefined).match;
}

/** The pad's series of that bout, from its own fields (the plan `MatchView` builds). */
const seriesOf = (match: MatchInfo, tablet: ReturnType<typeof wonOnTablet>) =>
  padSeries(
    duelBout(
      {
        bestOf: match.bestOf ?? null,
        phaseType: match.phaseType ?? null,
        matchNumberLabel: match.matchNumberLabel,
      },
      DUELS,
      tablet,
    ),
  );

describe('a duel bout read again with no summary keeps its phase', () => {
  it('a semi-final level at 2–2 of 4 is no decided draw: the extra duel is offered', () => {
    const shown = readAgainWithNoSummary('sf-1', 'SF1', summary('single_elim', 4));

    const series = seriesOf(shown, wonOnTablet(['red', 'red', 'blue', 'blue']));
    expect(series.decided).toBeNull();
    expect(series.awaitingStart).toBe(true);
    expect(shown.phaseType).toBe('single_elim');
  });

  it('a Pool bout of 3 ends at duel 3 though the bracket fights 4: no "Start duel 4"', () => {
    const shown = readAgainWithNoSummary('pool-1', 'L1-P1-M2', summary('pool', 3));

    const series = seriesOf(shown, wonOnTablet(['red', 'red', 'blue']));
    expect(series.decided).toEqual({ winnerColor: 'red' });
    expect(series.awaitingStart).toBe(false);
    expect(shown.phaseType).toBe('pool');
  });

  it('the tablet’s kept copy keeps it too (`withHeldRules`, `kept-bout.ts`)', () => {
    const held = boutOf(row('pool-1', 'L1-P1-M2'), summary('pool', 3));

    const kept = withHeldRules(boutOf(row('pool-1', 'L1-P1-M2'), null), held, undefined);

    expect(kept.phaseType).toBe('pool');
  });
});

describe('every other answer is as before', () => {
  it('an answer with its summary gives its own phase', () => {
    const held = boutOf(row('m-1', 'M3'), summary('pool', 1));

    const shown = withHeldRules(
      boutOf(row('m-1', 'M3'), summary('single_elim', 1)),
      held,
      undefined,
    );

    expect(shown.phaseType).toBe('single_elim');
  });

  it('a bout read first with no summary has no phase; another bout’s phase is never taken', () => {
    const first = nextShown(null, boutOf(row('m-1', 'M3'), null), undefined);
    expect(first.match.phaseType).toBeNull();
    const other = { match: boutOf(row('m-2', 'M4'), summary('pool', 1)), readAt: null };
    const now = { ...other, rulesChanged: false };
    const shown = nextShown(now, boutOf(row('m-1', 'M3'), null), undefined);
    expect(shown.match.phaseType).toBeNull();
  });
});
