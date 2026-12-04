/**
 * Survivor's pieces on their own (slice 3 plan, calls 18-20): who took what, when a team is out,
 * when the rule is legal, and when a bout is fought under it. The score of a bout not under
 * survivor stays the object it was, so the TF_v1 reference data cannot move.
 */
import { describe, expect, it } from 'vitest';
import {
  computeMatchFormatScore,
  EDITION_2026_10,
  pointsTaken,
  roundOutcome,
  survivorInForce,
  survivorRefusal,
  survivorTimeLeft,
  teamIsOut,
  timeIsFinished,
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
const TEAMS = {
  phaseType: 'pool' as const,
  matchNumberLabel: 'M1',
  redTeamSize: 3,
  blueTeamSize: 3,
};
const BOTH_TEAMS = { bothTeams: true };

let seq = 0;
function hit(value: number, bluePosition?: number): Exchange {
  seq += 1;
  return {
    id: `ex-${seq}`,
    clientUuid: `uuid-${seq}`,
    matchId: 'm1',
    sequence: seq,
    type: 'clean',
    occurredAt: '2026-12-03T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: value,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    bluePosition,
  };
}

/** The score of two clean red hits, 5 and 5, as it was before survivor. */
const TODAY = {
  redScore: 10,
  blueScore: 0,
  redWins: 0,
  blueWins: 0,
  redTargetPoints: 10,
  blueTargetPoints: 0,
  redTimesHit: 0,
  blueTimesHit: 2,
  doubles: 0,
  redVenuesWon: 2,
  blueVenuesWon: 0,
};

describe('pointsTaken', () => {
  const row = (blue: number, redPosition?: number | null) => ({ red: 0, blue, redPosition });

  it('counts what the other side gained on the number stamped on the side that took it', () => {
    const rows = [row(3, 1), row(2, 1), row(4, 2), row(1, null), row(1)];
    expect(pointsTaken(rows, { red: 3, blue: 3 }).red).toEqual({
      size: 3,
      byNumber: { 1: 5, 2: 4 },
      unnumbered: 2,
    });
  });

  it('with no size, every stamped number counts as itself', () => {
    expect(pointsTaken([row(2, 4)], { red: null, blue: null }).red).toEqual({
      size: null,
      byNumber: { 4: 2 },
      unnumbered: 0,
    });
  });

  it('with a size of 3, a hit stamped 4 counts with no number (call 20)', () => {
    expect(pointsTaken([row(2, 4)], { red: 3, blue: 3 }).red).toEqual({
      size: 3,
      byNumber: {},
      unnumbered: 2,
    });
  });
});

describe('teamIsOut', () => {
  const side = (byNumber: Record<number, number>, unnumbered = 0) => ({
    size: 3,
    byNumber,
    unnumbered,
  });

  it('is out when every Slot has taken N', () => {
    expect(teamIsOut(side({ 1: 5, 2: 5, 3: 5 }), 5)).toBe(true);
  });

  it('is not out at Anna 7, Ben 5, Chloé 3: 15 in all, Chloé still has 2', () => {
    expect(teamIsOut(side({ 1: 7, 2: 5, 3: 3 }), 5)).toBe(false);
  });

  it('is out at the same 15 with no number', () => {
    expect(teamIsOut(side({}, 15), 5)).toBe(true);
  });
});

describe('survivorRefusal', () => {
  const own = { teamSwap: OWN };

  it('refuses best-of 3 in the finals only, venues and a score that counts down, a code each', () => {
    expect(survivorRefusal({ ...own, bestOf: { pool: 1, bracket: 1, finals: 3 } })).toEqual({
      code: 'survivor_with_best_of',
    });
    expect(survivorRefusal({ ...own, bestOf: { finals: 3 } })).toEqual({
      code: 'survivor_with_best_of',
    });
    expect(survivorRefusal({ ...own, scoringUnit: 'venues' })).toEqual({
      code: 'survivor_with_venues',
    });
    expect(survivorRefusal({ ...own, scoringDirection: 'reverse_zero_loses' })).toEqual({
      code: 'survivor_counting_down',
    });
  });

  it('reads a partial format with the engine defaults: best-of 1, points, counting up', () => {
    expect(
      survivorRefusal({ ...own, scoringUnit: 'points', scoringDirection: 'normal' }),
    ).toBeNull();
    expect(survivorRefusal({ ...own, bestOf: { pool: 1, bracket: 1, finals: 1 } })).toBeNull();
    expect(
      survivorRefusal({
        ...own,
        bestOf: { pool: 1, bracket: 1, finals: 1 },
        scoringUnit: 'points',
      }),
    ).toBeNull();
    expect(survivorRefusal(own)).toBeNull();
  });

  it('refuses nothing for a legal rule, no rule, or another rule', () => {
    expect(survivorRefusal(survivor())).toBeNull();
    expect(survivorRefusal(config())).toBeNull();
    const together = { count: 'points', every: 5, who: 'together' } as const;
    expect(survivorRefusal({ teamSwap: together, scoringUnit: 'venues' })).toBeNull();
  });
});

describe('survivorInForce', () => {
  it('needs the rule, both sides teams and a format the refusal does not refuse', () => {
    expect(survivorInForce(survivor(), BOTH_TEAMS)).toBe(true);
    expect(survivorInForce(survivor(), { bothTeams: false })).toBe(false);
    expect(survivorInForce(config(), BOTH_TEAMS)).toBe(false);
    expect(survivorInForce(survivor({ scoringUnit: 'venues' }), BOTH_TEAMS)).toBe(false);
  });
});

describe('survivorTimeLeft (rulings 1289, 1290): the End waits, on the server and the pad', () => {
  it('while time is left, not once it is up', () => {
    expect(survivorTimeLeft(179_999, survivor(), 'single_elim', null)).toBe(true);
    expect(survivorTimeLeft(180_000, survivor(), 'single_elim', null)).toBe(false);
  });

  it('always in a phase with no time limit, where `timeIsFinished` reads time up', () => {
    const noLimit = survivor({ timeLimitsSeconds: { pool: 180, bracket: null, finals: 180 } });
    expect(timeIsFinished(0, noLimit, 'single_elim', null)).toBe(true);
    expect(survivorTimeLeft(0, noLimit, 'single_elim', null)).toBe(true);
    expect(survivorTimeLeft(3_600_000, noLimit, 'single_elim', null)).toBe(true);
  });
});

describe('a score not under survivor is the object it was', () => {
  it('an individual bout under a club survivor rule gets no survivor key', () => {
    const score = computeMatchFormatScore(
      { phaseType: 'pool' },
      [hit(5, 1), hit(5, 2)],
      survivor(),
    );
    expect(score).toStrictEqual(TODAY);
  });

  // A team bout carries the priced list on any rule (slice 4 plan, call 14); only the survivor key
  // is in question here.
  const teamToday = (hits: Exchange[]) => ({
    ...TODAY,
    priced: hits.map((row) => ({ id: row.id, red: 5, blue: 0 })),
  });

  it('a team bout with no rule, or another rule, gets no survivor key', () => {
    const hits = [hit(5, 1), hit(5, 2)];
    expect(computeMatchFormatScore(TEAMS, hits, config())).toStrictEqual(teamToday(hits));
    const together = { count: 'points', every: 5, who: 'together' } as const;
    const score = computeMatchFormatScore(TEAMS, hits, config({ teamSwap: together }));
    expect(score).toStrictEqual(teamToday(hits));
  });

  it('a best-of bout gets no survivor key', () => {
    const bestOf3 = survivor({ bestOf: { pool: 3, bracket: 3, finals: 3 } });
    const hits = [hit(5, 1), hit(5, 2)];
    expect(computeMatchFormatScore(TEAMS, hits, bestOf3)).toStrictEqual(teamToday(hits));
  });

  it('a team bout whose score counts down gets no survivor key, and ends at 0 as today', () => {
    // Kept by a kind switch (call 8): the refusal names it, so survivor is not in force.
    const countdown = survivor({ scoringDirection: 'reverse_zero_loses' });
    const score = computeMatchFormatScore(TEAMS, [hit(5, 1), hit(5, 2)], countdown);
    expect('survivor' in score).toBe(false);
    expect(score).toMatchObject({ redScore: 10, blueScore: 0 });
    expect(roundOutcome(TEAMS, score, countdown, EDITION_2026_10)).toEqual({
      autoOver: true,
      winnerColor: 'red',
      endReason: 'first_to_points',
    });
  });

  it('a team bout in venues gets no survivor key, and the venue count ends it as today', () => {
    const venues = survivor({
      scoringUnit: 'venues',
      venuesPerRound: { pool: 2, bracket: 2, finals: 2 },
    });
    const score = computeMatchFormatScore(TEAMS, [hit(5, 1), hit(5, 2)], venues);
    expect('survivor' in score).toBe(false);
    expect(roundOutcome(TEAMS, score, venues, EDITION_2026_10)).toEqual({
      autoOver: true,
      winnerColor: 'red',
      endReason: 'venue_limit',
    });
  });
});
