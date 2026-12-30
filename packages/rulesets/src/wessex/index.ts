/**
 * The three Wessex League rulesets, one engine (design of 2026-12-29).
 *
 *   Wessex League                    3 a win, 1 a draw; then hits for minus against; then doubles
 *   Wessex League (doubles penalty)  the same, less 1 for every second double in a bout
 *   Wessex League (wins only)        1 a win, no draws; then points for minus against; then doubles
 *
 * They rank a Pool their own way and change nothing in the bout: its score and its end are the
 * shared match format's, as a club formula ruleset's are.
 */
import {
  boutOutcomes,
  computeMatchFormatScore,
  EDITION_2026_10,
  endOnPointCapOrMaxDoubles,
  formatInForce,
  type AfterblowMode,
  type MatchFormatConfig,
} from '../match-format';
import { TF_V1_AFTERBLOW } from '../tf_v1';
import { DEFAULT_TARGETS } from '../tf_v1/targets';
import type {
  Exchange,
  Match,
  MatchScore,
  RankingRule,
  Ruleset,
  RulesetMetadata,
  ScoredMatch,
  ScorePoolFightersInput,
  StandingsColumn,
} from '../types';
import { WessexConfigSchema } from './config';

export {
  startWithoutPoolDraws,
  WessexConfigSchema,
  wessexDefaultConfig,
  type WessexConfig,
} from './config';

interface WessexRules {
  code: string;
  displayName: string;
  /** Points of a win and of a draw. */
  win: number;
  draw: number;
  /** Every second double of a bout costs both its fighters 1 point; the first is free. */
  everySecondDoubleCosts: boolean;
  /** The first tie-breaker: the points for minus against, else the hits. */
  tieBreak: 'points' | 'hits';
  /** False: a Pool bout needs a winner, and the settings that record a draw are refused. */
  hasPoolDraws: boolean;
  scoreFormula: string;
}

/** What one finished bout gives `side`. */
function pointsOf(bout: ScoredMatch, side: 'red' | 'blue', rules: WessexRules): number {
  const outcome = boutOutcomes(bout)[side];
  const result = outcome === 'win' ? rules.win : outcome === 'draw' ? rules.draw : 0;
  if (!rules.everySecondDoubleCosts) return result;
  const doubles = bout.exchanges.filter((ex) => ex.type === 'double' && !ex.voided).length;
  return result - Math.floor(doubles / 2);
}

function column(key: string, label: string, higherIsBetter: boolean): StandingsColumn {
  return { key, label, type: 'number', sortDesc: higherIsBetter };
}

const TIE_BREAK_COLUMNS: Record<WessexRules['tieBreak'], StandingsColumn[]> = {
  hits: [
    column('hitsFor', 'Hits for', true),
    column('hitsAgainst', 'Hits against', false),
    column('hitDiff', 'Hit difference', true),
  ],
  points: [
    column('ptsScored', 'Points scored', true),
    column('ptsConceded', 'Points conceded', false),
    column('diff', 'Differential', true),
  ],
};

const columnsOf = (rules: WessexRules): StandingsColumn[] => [
  column('score', 'Score', true),
  column('W', 'Wins', true),
  column('L', 'Losses', false),
  column('D', 'Draws', true),
  column('F', 'Forfeits', false),
  ...TIE_BREAK_COLUMNS[rules.tieBreak],
  column('doubles', 'Doubles', false),
];

const chainOf = (rules: WessexRules): RankingRule[] => [
  { key: 'score', direction: 'desc' },
  { key: rules.tieBreak === 'hits' ? 'hitDiff' : 'diff', direction: 'desc' },
  { key: 'doubles', direction: 'asc' },
];

const metadataOf = (rules: WessexRules): RulesetMetadata => ({
  // The league's own targets and afterblow are not known: TF_v1's, which a Tournament's buttons
  // can change.
  ...TF_V1_AFTERBLOW,
  targets: DEFAULT_TARGETS,
  hasMaxDoubles: true,
  hasPoolDraws: rules.hasPoolDraws,
  winBonus: null,
  doublePenaltyFormula: null,
  deepTargetDefault: null,
  shallowTargetDefault: null,
  scoreFormula: rules.scoreFormula,
});

/** Each entrant's points over the finished bouts; 0 for one who fought none. */
function scorePool(input: ScorePoolFightersInput, rules: WessexRules): Map<string, number> {
  const totals = new Map(input.entrantIds.map((id) => [id, 0]));
  const add = (id: string, points: number) => {
    const total = totals.get(id);
    if (total !== undefined) totals.set(id, total + points);
  };
  for (const bout of input.completedMatches) {
    add(bout.redSideId, pointsOf(bout, 'red', rules));
    add(bout.blueSideId, pointsOf(bout, 'blue', rules));
  }
  return totals;
}

function wessex(rules: WessexRules): Ruleset {
  const formatOf = (config: unknown): MatchFormatConfig =>
    formatInForce(WessexConfigSchema.parse(config ?? {}).matchFormat);
  return {
    code: rules.code,
    version: '1.0.0',
    displayName: rules.displayName,
    decisionEdition: EDITION_2026_10,

    computeMatchScore(
      match: Match,
      exchanges: Exchange[],
      afterblowMode: AfterblowMode,
      config: unknown,
    ) {
      return computeMatchFormatScore(match, exchanges, formatOf(config), afterblowMode);
    },

    isMatchOver(match: Match, score: MatchScore, config: unknown) {
      return endOnPointCapOrMaxDoubles(match, score, formatOf(config), EDITION_2026_10);
    },

    scorePoolFighters: (input) => scorePool(input, rules),
    standingsColumns: columnsOf(rules),
    rankingChain: chainOf(rules),
    metadata: metadataOf(rules),
  };
}

export const Wessex_League = wessex({
  code: 'Wessex_League',
  displayName: 'Wessex League',
  win: 3,
  draw: 1,
  everySecondDoubleCosts: false,
  tieBreak: 'hits',
  hasPoolDraws: true,
  scoreFormula: 'score = 3 × wins + draws',
});

export const Wessex_League_Doubles = wessex({
  code: 'Wessex_League_Doubles',
  displayName: 'Wessex League (doubles penalty)',
  win: 3,
  draw: 1,
  everySecondDoubleCosts: true,
  tieBreak: 'hits',
  hasPoolDraws: true,
  scoreFormula: 'score = 3 × wins + draws − 1 per second double of a bout',
});

export const Wessex_League_Wins = wessex({
  code: 'Wessex_League_Wins',
  displayName: 'Wessex League (wins only)',
  win: 1,
  draw: 0,
  everySecondDoubleCosts: false,
  tieBreak: 'points',
  hasPoolDraws: false,
  scoreFormula: 'score = wins',
});
