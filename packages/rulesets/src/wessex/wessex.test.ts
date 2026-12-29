/**
 * The three Wessex League rulesets (design of 2026-12-29): what a pool scores, and what each
 * declares. Bouts are `ScoredMatch` literals: a result is the bout's own, never its points.
 */
import { describe, expect, it } from 'vitest';
import type { Exchange, Match, Ruleset, ScoredMatch } from '../types';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '../match-format';
import { TF_v1 } from '../tf_v1';
import { TFv1DefaultConfig } from '../tf_v1/config';
import {
  Wessex_League,
  Wessex_League_Doubles,
  Wessex_League_Wins,
  wessexDefaultConfig,
} from './index';

const ALL = [Wessex_League, Wessex_League_Doubles, Wessex_League_Wins];

function hit(over: Partial<Exchange> = {}): Exchange {
  return {
    id: 'x',
    clientUuid: 'x',
    matchId: 'm',
    sequence: 1,
    type: 'clean',
    occurredAt: '',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    ...over,
  };
}

const double = (voided = false) => hit({ type: 'double', firstStrikerColor: null, voided });

/** A bout of Anna (red) against somebody new each time. */
let made = 0;
function bout(winner: 'anna' | 'them' | null, over: Partial<ScoredMatch> = {}): ScoredMatch {
  made += 1;
  const them = `them-${made}`;
  return {
    id: `m-${made}`,
    redSideId: 'anna',
    blueSideId: them,
    winnerSideId: winner === 'them' ? them : winner,
    endReason: null,
    redScore: 0,
    blueScore: 0,
    exchanges: [],
    ...over,
  };
}

const scoreOf = (ruleset: Ruleset, bouts: ScoredMatch[], id = 'anna') =>
  ruleset
    .scorePoolFighters({
      entrantIds: ['anna', ...bouts.map((b) => b.blueSideId)],
      completedMatches: bouts,
      afterblowMode: 'deductive',
      config: wessexDefaultConfig(ruleset.code),
    })
    .get(id);

const scoresOf = (bouts: ScoredMatch[]) => ALL.map((ruleset) => scoreOf(ruleset, bouts));

describe('the score', () => {
  it('is 10, 9 and 3 for Anna: 3 wins, a draw, and 2 doubles in one bout', () => {
    const bouts = [
      bout('anna'),
      bout('anna', { exchanges: [double(), double()] }),
      bout('anna'),
      bout(null),
    ];
    expect(scoresOf(bouts)).toEqual([10, 9, 3]);
  });

  it('counts the doubles bout by bout, every second one costing 1', () => {
    const doubles = (...perBout: Exchange[][]) =>
      scoreOf(
        Wessex_League_Doubles,
        perBout.map((exchanges) => bout('them', { exchanges })),
      );
    expect(doubles([double(), double(), double()])).toBe(-1);
    expect(doubles([double()], [double()], [double()])).toBe(0);
    expect(doubles([double(), double(true)])).toBe(0);
    expect(doubles([double(), double(), double(), double()])).toBe(-2);
  });

  it('takes the doubles off both fighters of the bout', () => {
    const fought = bout('anna', { exchanges: [double(), double()] });
    expect(scoreOf(Wessex_League_Doubles, [fought], fought.blueSideId)).toBe(-1);
  });

  it('gives nothing to either on a double loss', () => {
    const lost = bout(null, { endReason: 'max_doubles' });
    expect(scoresOf([lost])).toEqual([0, 0, 0]);
    expect(ALL.map((ruleset) => scoreOf(ruleset, [lost], lost.blueSideId))).toEqual([0, 0, 0]);
  });

  it('gives a level bout 1 point each, and nothing in wins only', () => {
    const level = bout(null);
    expect(scoresOf([level])).toEqual([1, 1, 0]);
    expect(ALL.map((ruleset) => scoreOf(ruleset, [level], level.blueSideId))).toEqual([1, 1, 0]);
  });

  it('reads the recorded winner, not the points: a forfeit wins on the lower score', () => {
    expect(scoresOf([bout('anna', { redScore: 2, blueScore: 5 })])).toEqual([3, 3, 1]);
  });

  it('is 0 for a fighter who fought nothing', () => {
    expect(ALL.map((ruleset) => scoreOf(ruleset, []))).toEqual([0, 0, 0]);
  });
});

describe('what each declares', () => {
  const keys = (ruleset: Ruleset) => ruleset.standingsColumns.map((column) => column.key);
  const chain = (ruleset: Ruleset) => ruleset.rankingChain.map((r) => `${r.key} ${r.direction}`);

  it('its name, its code and its version', () => {
    expect(ALL.map((r) => [r.code, r.displayName, r.version, r.decisionEdition])).toEqual([
      ['Wessex_League', 'Wessex League', '1.0.0', '2026-10'],
      ['Wessex_League_Doubles', 'Wessex League (doubles penalty)', '1.0.0', '2026-10'],
      ['Wessex_League_Wins', 'Wessex League (wins only)', '1.0.0', '2026-10'],
    ]);
  });

  it('ranks on the score, then the hits or the points, then the fewest doubles', () => {
    const byHits = ['score desc', 'hitDiff desc', 'doubles asc'];
    expect(ALL.map(chain)).toEqual([byHits, byHits, ['score desc', 'diff desc', 'doubles asc']]);
  });

  it('shows the columns it ranks on, and a score with no forced decimals', () => {
    const byHits = ['score', 'W', 'L', 'D', 'F', 'hitsFor', 'hitsAgainst', 'hitDiff', 'doubles'];
    const byPoints = ['score', 'W', 'L', 'D', 'F', 'ptsScored', 'ptsConceded', 'diff', 'doubles'];
    expect(ALL.map(keys)).toEqual([byHits, byHits, byPoints]);
    for (const ruleset of ALL) expect(ruleset.standingsColumns[0]).not.toHaveProperty('decimals');
  });

  it("starts from TF_v1's targets and afterblow, and keeps the doubles limit", () => {
    for (const { metadata } of ALL) {
      expect(metadata).toMatchObject({
        targets: TF_v1.metadata!.targets,
        hasAfterblow: true,
        defaultAfterblowMode: 'deductive',
        afterblowValuation: 'fixed',
        afterblowFixedValue: 1,
        hasMaxDoubles: true,
      });
    }
  });

  it('refuses pool draws in wins only, and offers the number per bout in all three', () => {
    expect(ALL.map((r) => r.metadata!.hasPoolDraws !== false)).toEqual([true, true, false]);
    expect(ALL.map((r) => r.metadata!.hasPerBout !== false)).toEqual([true, true, true]);
    expect(TF_v1.metadata!.hasPerBout).toBe(false);
  });
});

describe('the bout', () => {
  it('starts a pool bout of wins only on sudden death, and changes nothing else', () => {
    const { levelAtTime } = DEFAULT_MATCH_FORMAT_CONFIG;
    expect(wessexDefaultConfig('Wessex_League')).toEqual({
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
    });
    expect(wessexDefaultConfig('Wessex_League_Doubles')).toEqual({
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
    });
    expect(wessexDefaultConfig('Wessex_League_Wins')).toEqual({
      matchFormat: {
        ...DEFAULT_MATCH_FORMAT_CONFIG,
        levelAtTime: { ...levelAtTime, pool: [{ kind: 'sudden_death' }] },
      },
    });
  });

  it('is scored as TF_v1 scores it', () => {
    const match = { id: 'm', redSideId: 'r', blueSideId: 'b', phaseType: 'pool' } as Match;
    const fought = [
      hit({ firstStrikeValue: 2 }),
      hit({ type: 'afterblow', firstStrikeValue: 2, afterblowValue: 1 }),
      double(),
    ];
    const tf = TF_v1.computeMatchScore(match, fought, 'deductive', TFv1DefaultConfig);
    expect(tf).toMatchObject({ redScore: 3, blueScore: 0, doubles: 1 });
    for (const ruleset of ALL) {
      const config = wessexDefaultConfig(ruleset.code);
      expect(ruleset.computeMatchScore(match, fought, 'deductive', config)).toEqual(tf);
    }
  });
});
