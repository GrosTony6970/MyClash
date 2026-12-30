/**
 * "Decide the winner" (rulings 2055, 2056): the head referee says who wins a Match, and its score
 * stays as it stands. It is a result override (`match_forfeits`, reason `referee_decision`) with no
 * scores of its own, so everything that reads an override reads it: the bracket, the standings, the
 * HEMA Ratings file, the void.
 *
 * It parts from the organiser's override in two ways. The table records it, a piste PIN included,
 * because the score is not theirs to type and is not touched. And the same one sent again is
 * answered with its record: the pad's answer can be lost on the way back.
 */
import { OVERRIDE_OUTCOME, isOverrideReason, type ForfeitOutcome } from '@myclash/rulesets';
import { sideKey } from '@myclash/types/side-key';

type Row = Record<string, unknown>;

const DECISION = 'referee_decision';
const KEEP_CURRENT = 'keep_current';

/** A referee's decision with no scores typed. With scores it is the organiser's override. */
export const isWinnerDecision = (dto: { reason: string; explicitScores?: unknown }): boolean =>
  dto.reason === DECISION && dto.explicitScores === undefined;

/** What an override does to the score: a decision keeps it, a correction states it. */
export const overrideOutcomeOf = (dto: {
  reason: string;
  explicitScores?: unknown;
}): ForfeitOutcome =>
  isWinnerDecision(dto) ? { ...OVERRIDE_OUTCOME, scorePolicy: KEEP_CURRENT } : OVERRIDE_OUTCOME;

/** Is this live record a winner decision? */
export const isDecisionRecord = (record: Row): boolean =>
  record['reason'] === DECISION && record['score_policy'] === KEEP_CURRENT;

/** Is this live record this very decision, against the same side? */
export const isSameDecision = (record: Row, losingSideId: string): boolean =>
  isDecisionRecord(record) &&
  sideKey(
    record['forfeiting_registration_id'] as string | null,
    record['forfeiting_team_id'] as string | null,
  ) === losingSideId;

/**
 * The policy a duel bout's points are read by (`seriesPoints`, calls 24 and 25), of its live record.
 * An override that states a score never enters the points; a decision states none, so the hits of an
 * open duel count as they stand.
 */
export const pointsPolicyOf = (record: Row): string | null => {
  const policy = record['score_policy'] as string;
  return isOverrideReason(record['reason'] as string) && policy !== KEEP_CURRENT ? null : policy;
};
