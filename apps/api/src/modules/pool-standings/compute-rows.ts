import { boutOutcomes, computeAggregates } from '@myclash/rulesets';
import type { BoutOutcome } from '@myclash/rulesets';
import type {
  Exchange,
  FighterAggregates,
  RankingRule,
  Ruleset,
  StandingsColumn,
} from '@myclash/rulesets';
import { applyRanking, countHits, type HitCount, type StandingsRow } from '@myclash/rules/results';
import { roundScore } from '@myclash/types/score-decimals';
import { boutPoints } from '@myclash/types/series-board';
import { sideKey } from '@myclash/types/side-key';
import { sideLabel } from '../matches/side-label';
import { boutSideKeys, seatKey, type CompletedBout, type StandingsMember } from './pool-rows';
import { scoredMatchFormat } from '../matches/scored-match-format';
import { poolScoresByRegistration } from './ruleset-scores';

/**
 * Turn a set of fighters and their completed bouts into ranked standings rows.
 *
 * Extracted verbatim from PoolStandingsService.computeRows so Swiss can reuse
 * the ruleset-driven half of a standings table — W/D/L, points for and against,
 * hits given and received, doubles, forfeits, and the ruleset's own `score` —
 * without reimplementing it and drifting.
 *
 * Takes a MEMBER LIST rather than a pool, because that is the only thing about
 * it that was pool-shaped. Everything else here is about fighters and results.
 *
 * The pool path must stay behaviour-identical through this move; that is what
 * pool-standings.service.test.ts guards.
 */

/** The standings column each outcome lands in. */
const COLUMN_FOR: Record<BoutOutcome, string> = { win: 'W', loss: 'L', draw: 'D' };

export type { StandingsMember } from './pool-rows';

export interface ComputeRowsInput {
  members: StandingsMember[];
  completedMatches: CompletedBout[];
  columns: StandingsColumn[];
  rankingChain: RankingRule[];
  status: 'in_progress' | 'completed';
  exchangesByMatch: Map<string, Exchange[]>;
  forfeitCountByReg: Map<string, number>;
  ruleset: Ruleset;
  runtimeConfig: unknown;
  /**
   * The TOURNAMENT's afterblow mode. Required: it changes every derived number,
   * and a default of 'full' against a product default of 'deductive' is how a
   * caller silently scores a bout the wrong way.
   */
  afterblowMode: 'full' | 'deductive';
  /**
   * The bouts are series of duels (the Tournament's format of now, call 26): a bout's points are
   * the sum of its duels (`boutPoints`). Required: false keeps every other bout's row as its points.
   */
  duels: boolean;
  /**
   * Compute the ruleset's `score` even when the columns do not declare one.
   *
   * The POOL path leaves this false, which is what keeps its behaviour
   * byte-identical: it calls the ruleset only when a `score` column exists.
   * Swiss opts in independently, because ranking by the ruleset score is
   * offered on every ruleset — and when the ruleset declares no score column,
   * Swiss adds one to the display rather than ranking on a value the reader
   * cannot see.
   */
  forceScore?: boolean;
  /**
   * Divide the ruleset's `score` by the bouts each fighter finished, and fill `winsPerBout`
   * (`poolRanking`, Pools of different sizes). Absent is off: a Swiss phase passes nothing.
   */
  perBout?: boolean;
}

/** `total` over the bouts a fighter finished: 0 with none, never NaN. */
function overBouts(total: number, stats: Record<string, number>): number {
  const bouts = (stats['W'] ?? 0) + (stats['L'] ?? 0) + (stats['D'] ?? 0);
  return bouts === 0 ? 0 : total / bouts;
}

export function computeStandingsRows(input: ComputeRowsInput): StandingsRow[] {
  const {
    members,
    completedMatches,
    columns,
    rankingChain,
    status,
    exchangesByMatch,
    forfeitCountByReg,
    ruleset,
    runtimeConfig,
    afterblowMode,
    duels,
    forceScore = false,
    perBout = false,
  } = input;

  const statsByReg = new Map<string, Record<string, number>>();
  const declaresScore = columns.some((col) => col.key === 'score');
  // Per-fighter exchange aggregates (targetPoints/timesHit/doubles/wins),
  // accumulated across the bouts, and the source of the generic stat columns.
  const aggByReg = new Map<string, FighterAggregates>();
  // Who struck first, each exchange once: not `aggByReg`'s times hit (see `countHits`).
  const hitsByReg = new Map<string, HitCount>();
  for (const member of members) {
    const empty: Record<string, number> = {};
    for (const col of columns) {
      empty[col.key] = 0;
    }
    statsByReg.set(seatKey(member), empty);
    aggByReg.set(seatKey(member), { wins: 0, targetPoints: 0, timesHit: 0, doubles: 0 });
    hitsByReg.set(seatKey(member), { hitsFor: 0, hitsAgainst: 0 });
  }

  const { scoringUnit: unit } = scoredMatchFormat(runtimeConfig, ruleset);
  const pricing = { afterblowMode, unit };
  for (const m of completedMatches) {
    const sides = boutSideKeys(m);
    const red = sides && statsByReg.get(sides.redSideId);
    const blue = sides && statsByReg.get(sides.blueSideId);
    if (!sides || !red || !blue) continue;
    const winnerSideId = sideKey(m.winner_registration_id, m.winner_team_id);
    const { red: rs, blue: bs } = boutPoints(m, duels, m.forfeit_policy ?? null);

    red['ptsScored'] = (red['ptsScored'] ?? 0) + rs;
    red['ptsConceded'] = (red['ptsConceded'] ?? 0) + bs;
    blue['ptsScored'] = (blue['ptsScored'] ?? 0) + bs;
    blue['ptsConceded'] = (blue['ptsConceded'] ?? 0) + rs;

    // These columns used to be derived from the SCORES alone, so they
    // contradicted the bout's own `winner_registration_id` wherever the two
    // can differ — and a forfeit with `scorePolicy: 'keep_current'` keeps the
    // live score while naming the OPPONENT as winner, so the fighter who
    // forfeited was credited with the W in the table they are ranked on.
    const outcome = boutOutcomes({
      winnerSideId,
      redSideId: sides.redSideId,
      blueSideId: sides.blueSideId,
      endReason: m.end_reason,
    });
    red[COLUMN_FOR[outcome.red]] = (red[COLUMN_FOR[outcome.red]] ?? 0) + 1;
    blue[COLUMN_FOR[outcome.blue]] = (blue[COLUMN_FOR[outcome.blue]] ?? 0) + 1;

    // Accumulate the canonical per-fighter aggregates from this match's
    // exchanges (hits given/received, doubles) + the win count the score
    // formula needs. `computeAggregates` asks for the one field it reads, so
    // this is a plain object rather than a row cast into a domain type.
    const matchExchanges = exchangesByMatch.get(m.id) ?? [];
    const rulesetMatch = { redSideId: sides.redSideId };
    for (const entrantId of [sides.redSideId, sides.blueSideId]) {
      const acc = aggByReg.get(entrantId);
      const hits = hitsByReg.get(entrantId);
      if (!acc || !hits) continue;
      const struck = countHits(entrantId, rulesetMatch, matchExchanges, unit);
      hits.hitsFor += struck.hitsFor;
      hits.hitsAgainst += struck.hitsAgainst;
      const a = computeAggregates(
        entrantId,
        rulesetMatch,
        matchExchanges,
        winnerSideId === entrantId,
        pricing,
      );
      acc.wins += a.wins;
      acc.targetPoints += a.targetPoints;
      acc.timesHit += a.timesHit;
      acc.doubles += a.doubles;
    }
  }

  for (const stats of statsByReg.values()) {
    if ('diff' in stats) {
      stats['diff'] = (stats['ptsScored'] ?? 0) - (stats['ptsConceded'] ?? 0);
    }
  }

  // `score` is the one ruleset-SPECIFIC column, so the ruleset computes it.
  // This used to call TF_v1's computeScore directly, which meant an
  // org-authored pool was scored and ranked by the federal formula instead of
  // the author's own scoreFormula.
  const scoreByReg =
    declaresScore || forceScore
      ? poolScoresByRegistration(
          ruleset,
          members,
          completedMatches,
          exchangesByMatch,
          afterblowMode,
          runtimeConfig,
        )
      : new Map<string, number>();

  // Extended columns derived from exchanges + forfeits. Only assign keys the
  // active ruleset actually declares (Generic_PointsCap declares none of these
  // and stays untouched). The ranking reads the score at the decimals the tables
  // print (ruling 1880), with the ruleset's own tiebreaks after it.
  for (const [regId, stats] of statsByReg) {
    const agg = aggByReg.get(regId) ?? { wins: 0, targetPoints: 0, timesHit: 0, doubles: 0 };
    if ('hitsGiven' in stats) stats['hitsGiven'] = agg.targetPoints;
    if ('hitsReceived' in stats) stats['hitsReceived'] = agg.timesHit;
    if ('doubles' in stats) stats['doubles'] = agg.doubles;
    const { hitsFor, hitsAgainst } = hitsByReg.get(regId) ?? { hitsFor: 0, hitsAgainst: 0 };
    if ('hitsFor' in stats) stats['hitsFor'] = hitsFor;
    if ('hitsAgainst' in stats) stats['hitsAgainst'] = hitsAgainst;
    if ('hitDiff' in stats) stats['hitDiff'] = hitsFor - hitsAgainst;
    if ('score' in stats) {
      const score = scoreByReg.get(regId) ?? 0;
      stats['score'] = roundScore(perBout ? overBouts(score, stats) : score);
    }
    if ('winsPerBout' in stats) {
      stats['winsPerBout'] = roundScore(overBouts(stats['W'] ?? 0, stats));
    }
    if ('F' in stats) stats['F'] = forfeitCountByReg.get(regId) ?? 0;
    // forceScore with no declared column: carry the value so a caller that adds
    // its own `score` column can render it. Harmless for the pool path, which
    // never sets forceScore.
    if (forceScore && !('score' in stats)) {
      stats['score'] = roundScore(scoreByReg.get(regId) ?? 0);
    }
  }

  const rows: StandingsRow[] = members.map((member) => {
    const label = sideLabel(member.registrations, member.teams ?? null);
    return {
      rank: 0,
      entrantId: seatKey(member),
      displayName: label.name,
      club: label.club,
      status,
      stats: statsByReg.get(seatKey(member)) ?? {},
    };
  });

  return applyRanking(rows, rankingChain);
}
