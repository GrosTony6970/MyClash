/**
 * Survivor through the one scorer and the one decider (slice 3 plan, calls 19 and 20; rulings
 * 1232 and 1234). Paris (red) hits Lyon (blue). Teams of 3, 5 points each: a team is out at 15.
 * The cap of 10 is hidden under survivor (ruling 1231), so it must never end these bouts.
 */
import { describe, expect, it } from 'vitest';
import {
  boutOutcomes,
  computeMatchFormatScore,
  EDITION_2026_10,
  isDoubleLossBout,
  roundOutcome,
  teamOutOutcome,
  type Exchange,
  type MatchFormatConfig,
} from './index';

function config(over: Partial<MatchFormatConfig> = {}): MatchFormatConfig {
  return {
    pointCap: 10,
    scoringDirection: 'normal',
    timerMode: 'countdown',
    timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
    softClockLimitSeconds: 0,
    maxDoubleHits: null,
    maxDoubleHitOutcome: 'double_loss_zero_scores',
    bestOf: { pool: 1, bracket: 1, finals: 1 },
    levelAtTime: {
      pool: [{ kind: 'draw' }],
      bracket: [{ kind: 'sudden_death' }],
      finals: [{ kind: 'sudden_death' }],
    },
    scoringUnit: 'points',
    venuesPerRound: { pool: 5, bracket: 5, finals: 5 },
    stopWhenDecided: false,
    ...over,
  };
}

/** "Each team on its own, 5 points". */
const OWN: MatchFormatConfig['teamSwap'] = { count: 'points', every: 5, who: 'own' };
const survivor = (over: Partial<MatchFormatConfig> = {}) => config({ teamSwap: OWN, ...over });

const POOL_TEAMS = {
  phaseType: 'pool' as const,
  matchNumberLabel: 'M1',
  redTeamSize: 3,
  blueTeamSize: 3,
};
const BRACKET_TEAMS = { ...POOL_TEAMS, phaseType: 'single_elim' as const, matchNumberLabel: 'QF1' };
const POOL_INDIVIDUAL = { phaseType: 'pool' as const, matchNumberLabel: 'M1' };

let seq = 0;
function ex(over: Partial<Exchange>): Exchange {
  seq += 1;
  return {
    id: `ex-${seq}`,
    clientUuid: `uuid-${seq}`,
    matchId: 'm1',
    sequence: seq,
    type: 'clean',
    occurredAt: '2026-12-03T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    ...over,
  };
}
/** Paris hits Lyon's Fighter number `position` (no number: undefined) for `value`. */
const parisHits = (value: number, position?: number) =>
  ex({ firstStrikerColor: 'red', firstStrikeValue: value, bluePosition: position });
/** Lyon hits Paris's Fighter number `position` for `value`. */
const lyonHits = (value: number, position?: number) =>
  ex({ firstStrikerColor: 'blue', firstStrikeValue: value, redPosition: position });

type Bout = Parameters<typeof computeMatchFormatScore>[0] & Parameters<typeof roundOutcome>[0];
function decide(bout: Bout, exchanges: Exchange[], format = survivor()) {
  const score = computeMatchFormatScore(bout, exchanges, format);
  return { score, ...roundOutcome(bout, score, format, EDITION_2026_10) };
}

const OPEN = { autoOver: false, winnerColor: null, endReason: null };
const LYON_OUT = { autoOver: true, winnerColor: 'red', endReason: 'team_out' };

describe('a team is out by its Slots (design verification: "survivor out by slots")', () => {
  it('Anna 5, Ben 5, Chloé 4 is not out; one more on Chloé is, and Paris wins', () => {
    const hits = [parisHits(5, 1), parisHits(5, 2), parisHits(4, 3)];
    expect(decide(POOL_TEAMS, hits)).toMatchObject(OPEN);
    expect(decide(POOL_TEAMS, [...hits, parisHits(1, 3)])).toMatchObject(LYON_OUT);
  });

  it('a team with no names is out at size x N in total: 14 is not, 15 is', () => {
    const hits = [parisHits(5), parisHits(5), parisHits(4)];
    expect(decide(POOL_TEAMS, hits)).toMatchObject(OPEN);
    expect(decide(POOL_TEAMS, [...hits, parisHits(1)])).toMatchObject(LYON_OUT);
  });
});

describe('ruling 1234: points past a number are lost, points with no number count', () => {
  it('Anna takes 6, which counts 5; three hits with no number count toward 15', () => {
    const hits = [parisHits(6, 1), parisHits(5, 2), parisHits(1, 3)];
    const unnumbered = [parisHits(1), parisHits(1), parisHits(1)];
    expect(decide(POOL_TEAMS, [...hits, ...unnumbered])).toMatchObject(OPEN);
    expect(decide(POOL_TEAMS, [...hits, ...unnumbered, parisHits(1)])).toMatchObject(LYON_OUT);
  });

  it('a number above the team size counts with no number', () => {
    const { score } = decide(POOL_TEAMS, [parisHits(3, 4), parisHits(2, 1)]);
    expect(score.survivor?.blue).toEqual({ size: 3, byNumber: { 1: 2 }, unnumbered: 3 });
  });

  it('a Reserve stamped as number 2 adds to number 2: no new life', () => {
    // Ben takes 3 at number 2; Dana, a Reserve, comes on as number 2 and takes 2.
    const { score } = decide(POOL_TEAMS, [parisHits(3, 2), parisHits(2, 2)]);
    expect(score.survivor?.blue.byNumber).toEqual({ 2: 5 });
  });
});

describe('what an Exchange takes', () => {
  it('an afterblow takes from both, under the bout afterblow mode', () => {
    const afterblow = ex({
      type: 'afterblow',
      firstStrikerColor: 'red',
      firstStrikeValue: 3,
      afterblowValue: 1,
      redPosition: 1,
      bluePosition: 2,
    });
    const full = computeMatchFormatScore(POOL_TEAMS, [afterblow], survivor(), 'full');
    expect(full.survivor?.blue.byNumber).toEqual({ 2: 3 });
    expect(full.survivor?.red.byNumber).toEqual({ 1: 1 });
    const deductive = computeMatchFormatScore(POOL_TEAMS, [afterblow], survivor(), 'deductive');
    expect(deductive.survivor?.blue.byNumber).toEqual({ 2: 2 });
    expect(deductive.survivor?.red.byNumber).toEqual({});
  });

  it('a double takes what each side gained, which is nothing', () => {
    const double = ex({ type: 'double', firstStrikerColor: null, redPosition: 1, bluePosition: 1 });
    const { score } = decide(POOL_TEAMS, [double]);
    expect(score.survivor).toEqual({
      red: { size: 3, byNumber: {}, unnumbered: 0 },
      blue: { size: 3, byNumber: {}, unnumbered: 0 },
    });
  });

  it('a board a card moved past the cap does not end a survivor bout', () => {
    const { score } = decide(POOL_TEAMS, [parisHits(5, 1), parisHits(5, 2), parisHits(4, 3)]);
    // A card's points join the board after the scorer, as the server adds them.
    const carded = { ...score, redScore: score.redScore + 3 };
    expect(roundOutcome(POOL_TEAMS, carded, survivor(), EDITION_2026_10)).toEqual(OPEN);
  });

  it('a team out ends no bout that plays best-of 3 (teamOutOutcome asks the phase again)', () => {
    const { score } = decide(POOL_TEAMS, [parisHits(5, 1), parisHits(5, 2), parisHits(5, 3)]);
    expect(teamOutOutcome(POOL_TEAMS, score, survivor())).toMatchObject({ endReason: 'team_out' });
    const bestOf3 = survivor({ bestOf: { pool: 3, bracket: 1, finals: 1 } });
    expect(teamOutOutcome(POOL_TEAMS, score, bestOf3)).toBeNull();
  });

  it('a board the doubles limit wipes keeps its tally, and ends at the limit', () => {
    const double = () => ex({ type: 'double', firstStrikerColor: null });
    const format = survivor({ maxDoubleHits: 2 });
    const decided = decide(POOL_TEAMS, [parisHits(4, 1), double(), double()], format);
    expect(decided.score).toMatchObject({ redScore: 0, blueScore: 0 });
    expect(decided.score.survivor?.blue.byNumber).toEqual({ 1: 4 });
    expect(decided).toMatchObject({ autoOver: true, winnerColor: null, endReason: 'max_doubles' });
  });

  it('a voided hit takes nothing', () => {
    const { score } = decide(POOL_TEAMS, [{ ...parisHits(5, 1), voided: true }]);
    expect(score.survivor?.blue).toEqual({ size: 3, byNumber: {}, unnumbered: 0 });
  });
});

describe('both teams out on one afterblow (ruling 1232)', () => {
  // Each side has taken 14: numbers 1 and 2 used up, number 3 at 4. Board 14-14.
  const both = [
    parisHits(5, 1),
    parisHits(5, 2),
    parisHits(4, 3),
    lyonHits(5, 1),
    lyonHits(5, 2),
    lyonHits(4, 3),
  ];
  const afterblow = (strike: number, after: number) =>
    ex({
      type: 'afterblow',
      firstStrikerColor: 'red',
      firstStrikeValue: strike,
      afterblowValue: after,
      redPosition: 3,
      bluePosition: 3,
    });

  it('the leader on the board wins', () => {
    expect(decide(BRACKET_TEAMS, [...both, afterblow(2, 1)])).toMatchObject(LYON_OUT);
  });

  it('a level board is a draw in a Pool', () => {
    expect(decide(POOL_TEAMS, [...both, afterblow(1, 1)])).toMatchObject({
      autoOver: true,
      winnerColor: null,
      endReason: 'team_out',
    });
  });

  it('a level board in a bracket is not over', () => {
    expect(decide(BRACKET_TEAMS, [...both, afterblow(1, 1)])).toMatchObject(OPEN);
  });
});

describe('the cap is not read under survivor (ruling 1231)', () => {
  it('10-0 is not over with survivor; the same format ends at 10 without it', () => {
    const ten = [parisHits(5, 1), parisHits(5, 2)];
    expect(decide(POOL_TEAMS, ten)).toMatchObject({ ...OPEN, score: { redScore: 10 } });
    // An individual bout under a club's survivor rule keeps its cap (call 8).
    expect(decide(POOL_INDIVIDUAL, ten)).toMatchObject({
      autoOver: true,
      winnerColor: 'red',
      endReason: 'first_to_points',
    });
  });

  it('one side with no size is not survivor: no tally, and 10 on Lyon ends at the cap', () => {
    // "Both team sizes given" (call 18): one size missing is not enough.
    const oneSize = { ...POOL_TEAMS, blueTeamSize: null };
    const decided = decide(oneSize, [parisHits(5, 1), parisHits(5, 2)]);
    expect(decided.score).not.toHaveProperty('survivor');
    expect(decided).toMatchObject({
      autoOver: true,
      winnerColor: 'red',
      endReason: 'first_to_points',
    });
  });
});

describe('a bout ended team_out reads as a win and a loss (S3 pins)', () => {
  it('is never a loss for both: only `max_doubles` is', () => {
    expect(isDoubleLossBout('team_out')).toBe(false);
  });

  it('the stored winner wins, the other side loses', () => {
    const paris = { redSideId: 'paris', blueSideId: 'lyon', endReason: 'team_out' };
    expect(boutOutcomes({ ...paris, winnerSideId: 'paris' })).toEqual({ red: 'win', blue: 'loss' });
  });
});
