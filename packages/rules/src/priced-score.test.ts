/**
 * The priced list (slice 4 plan, call 14): on a team bout the scorer adds `priced`, what each side
 * gained on each live Exchange, priced by `exchangeDeltas` as the board itself is. An individual
 * bout keeps the score it had, with no `priced` key, so the TF_v1 goldens cannot move. Paris (red)
 * fights Lyon (blue), teams of 3.
 */
import { describe, expect, it } from 'vitest';
import {
  computeMatchFormatScore,
  exchangeDeltas,
  type AfterblowMode,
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

const TEAM_BOUT = { phaseType: 'pool' as const, redTeamSize: 3, blueTeamSize: 3 };
const INDIVIDUAL_BOUT = { phaseType: 'pool' as const };

let seq = 0;
function ex(over: Partial<Exchange>): Exchange {
  seq += 1;
  return {
    id: `ex-${seq}`,
    clientUuid: `uuid-${seq}`,
    matchId: 'm1',
    sequence: seq,
    type: 'clean',
    occurredAt: '2026-12-04T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    ...over,
  };
}

/**
 * Paris 3 clean, Lyon 2 clean, Paris 3 with Lyon's afterblow of 1, a double, a "no exchange",
 * and a voided Lyon 4.
 */
function bout() {
  return {
    parisClean: ex({ firstStrikerColor: 'red', firstStrikeValue: 3 }),
    lyonClean: ex({ firstStrikerColor: 'blue', firstStrikeValue: 2 }),
    afterblow: ex({
      type: 'afterblow',
      firstStrikerColor: 'red',
      firstStrikeValue: 3,
      afterblowValue: 1,
    }),
    double: ex({ type: 'double', firstStrikerColor: null, firstStrikeValue: null }),
    none: ex({
      type: 'no_exchange',
      firstStrikerColor: null,
      firstStrikeValue: null,
      noExchangeReason: 'off_target',
    }),
    voided: ex({ firstStrikerColor: 'blue', firstStrikeValue: 4, voided: true }),
  };
}
const rows = (b: ReturnType<typeof bout>) => Object.values(b);

/** What the bout above scores, the same in every unit and direction: who was hit, the doubles. */
const HITS = {
  redWins: 0,
  blueWins: 0,
  redTimesHit: 2,
  blueTimesHit: 1,
  doubles: 1,
  redVenuesWon: 1,
  blueVenuesWon: 1,
};

describe('an individual bout keeps the score it had: no priced key', () => {
  it('in points: Paris 3 + 3, Lyon 2 + the afterblow 1', () => {
    const score = computeMatchFormatScore(INDIVIDUAL_BOUT, rows(bout()), config(), 'full');
    expect(score).toEqual({
      ...HITS,
      redScore: 6,
      blueScore: 3,
      redTargetPoints: 6,
      blueTargetPoints: 3,
    });
    expect(score).not.toHaveProperty('priced');
  });

  it('in venues: one clean hit each', () => {
    const format = config({ scoringUnit: 'venues' });
    const score = computeMatchFormatScore(INDIVIDUAL_BOUT, rows(bout()), format, 'full');
    expect(score).toEqual({
      ...HITS,
      redScore: 1,
      blueScore: 1,
      redTargetPoints: 1,
      blueTargetPoints: 1,
    });
    expect(score).not.toHaveProperty('priced');
  });

  it('counting down from 10', () => {
    const format = config({ scoringDirection: 'reverse_zero_loses' });
    const score = computeMatchFormatScore(INDIVIDUAL_BOUT, rows(bout()), format, 'full');
    expect(score).toEqual({
      ...HITS,
      redScore: 7,
      blueScore: 4,
      redTargetPoints: 6,
      blueTargetPoints: 3,
      redBelowZero: 0,
      blueBelowZero: 0,
    });
    expect(score).not.toHaveProperty('priced');
  });
});

describe('a team bout: one priced entry per live Exchange, in order', () => {
  const expectedUnder = (mode: AfterblowMode, live: Exchange[]) =>
    live.map((row) => {
      const { red, blue } = exchangeDeltas(row, mode, 'points');
      return { id: row.id, red, blue };
    });

  it('under full: each entry is exchangeDeltas of its row; the afterblow scores both sides', () => {
    const b = bout();
    const score = computeMatchFormatScore(TEAM_BOUT, rows(b), config(), 'full');
    const live = [b.parisClean, b.lyonClean, b.afterblow, b.double, b.none];
    expect(score.priced).toEqual(expectedUnder('full', live));
    expect(score.priced).toEqual([
      { id: b.parisClean.id, red: 3, blue: 0 },
      { id: b.lyonClean.id, red: 0, blue: 2 },
      { id: b.afterblow.id, red: 3, blue: 1 },
      { id: b.double.id, red: 0, blue: 0 },
      { id: b.none.id, red: 0, blue: 0 },
    ]);
  });

  it("under deductive: the afterblow is the first striker's netted value, the other side 0", () => {
    const b = bout();
    const score = computeMatchFormatScore(TEAM_BOUT, rows(b), config(), 'deductive');
    const live = [b.parisClean, b.lyonClean, b.afterblow, b.double, b.none];
    expect(score.priced).toEqual(expectedUnder('deductive', live));
    expect(score.priced?.[2]).toEqual({ id: b.afterblow.id, red: 2, blue: 0 });
  });

  it('a voided Exchange has no entry', () => {
    const b = bout();
    const score = computeMatchFormatScore(TEAM_BOUT, rows(b), config(), 'full');
    expect(score.priced?.map((entry) => entry.id)).not.toContain(b.voided.id);
    expect(score.priced).toHaveLength(5);
  });

  it('a team bout with no Exchange carries an empty list', () => {
    expect(computeMatchFormatScore(TEAM_BOUT, [], config(), 'full').priced).toEqual([]);
  });

  it('a bout zeroed by the doubles limit still carries priced', () => {
    const doubles = [1, 2, 3].map(() =>
      ex({ type: 'double', firstStrikerColor: null, firstStrikeValue: null }),
    );
    const hit = ex({ firstStrikerColor: 'red', firstStrikeValue: 2 });
    const format = config({ maxDoubleHits: 3, maxDoubleHitOutcome: 'double_loss_zero_scores' });
    const score = computeMatchFormatScore(TEAM_BOUT, [hit, ...doubles], format, 'full');
    expect(score).toMatchObject({ redScore: 0, blueScore: 0 });
    expect(score.priced).toEqual([
      { id: hit.id, red: 2, blue: 0 },
      ...doubles.map((row) => ({ id: row.id, red: 0, blue: 0 })),
    ]);
  });
});
