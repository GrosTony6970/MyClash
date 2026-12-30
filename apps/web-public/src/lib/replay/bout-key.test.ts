import { describe, expect, it } from 'vitest';
import type { ExchangeRow, MatchScoreCorrection, Penalty } from '@myclash/ui';
import { boutKeyOf } from './bout-key';

/** When a finished bout is another one than before: the design's test 9. */
const BOARD = {
  status: 'completed',
  hiddenFromPublic: false,
  endReason: 'first_to_points',
  winnerSideId: 'reg-lea',
  redSideId: 'reg-lea',
  blueSideId: 'reg-marc',
  redScore: 2,
  blueScore: 0,
  currentRound: 1,
  redRoundWins: 0,
  blueRoundWins: 0,
  roundsJson: null,
};
const HIT: ExchangeRow = {
  id: 'x1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-26T10:00:01.000Z',
  clockTimeMs: 1_000,
  scoringSide: 'red',
  scoreDelta: 1,
  defenderDelta: null,
  round_number: 1,
};
const HITS = [HIT, { ...HIT, id: 'x2', sequence: 2 }];
const CARD: Penalty = {
  id: 'p1',
  sequence: 1,
  registration_id: 'reg-marc',
  team_id: null,
  card: 'yellow',
  source: 'ruleset',
  short_name: null,
  reason: null,
  score_delta: 0,
  causes_match_forfeit: false,
  voided: false,
  occurred_at: '2026-12-26T10:00:03.000Z',
  round_number: 1,
};
const CORRECTION: MatchScoreCorrection = {
  id: 'c1',
  client_uuid: 'uuid-c1',
  match_id: 'm1',
  registration_id: 'reg-lea',
  team_id: null,
  points: 1,
  sequence: 3,
  round_number: 1,
  clock_time_ms: 4_000,
  occurred_at: '2026-12-26T10:00:04.000Z',
  voided: false,
};
const key = (
  board: object = {},
  hits = HITS,
  cards = [CARD],
  format: unknown = { bestOf: 1 },
  corrections = [CORRECTION],
) => boutKeyOf({ ...BOARD, ...board }, { exchanges: hits, penalties: cards, corrections }, format);
const corrected = (...rows: MatchScoreCorrection[]) => key({}, HITS, [CARD], { bestOf: 1 }, rows);

describe('the key of a finished bout', () => {
  it('is one for two reads of the same bout: another order, another way to write the time, more fields', () => {
    const live = { ...HIT, occurredAt: '2026-12-26T10:00:01+00:00', client_uuid: 'uuid-1' };
    expect(key({ endedAt: 'later' }, [HITS[1]!, live])).toBe(key());
  });

  it.each([
    ['a hit is voided', key({}, [HIT, { ...HITS[1]!, voided: true }])],
    ['a hit has other points', key({}, [HIT, { ...HITS[1]!, scoreDelta: 2 }])],
    ['a hit is the other side’s', key({}, [HIT, { ...HITS[1]!, scoringSide: 'blue' }])],
    ['a hit comes', key({}, [...HITS, { ...HIT, id: 'x3' }])],
    ['a card is voided', key({}, HITS, [{ ...CARD, voided: true }])],
    ['a card costs a point', key({}, HITS, [{ ...CARD, score_delta: -1 }])],
    ['a score correction is voided', corrected({ ...CORRECTION, voided: true })],
    ['a score correction has other points', corrected({ ...CORRECTION, points: 2 })],
    ['the score changes', key({ redScore: 3 })],
    ['the rounds won change', key({ redRoundWins: 1 })],
    ['the winner changes', key({ winnerSideId: 'reg-marc' })],
    ['the bout is reopened', key({ status: 'running' })],
    ['the bout is hidden', key({ hiddenFromPublic: true })],
    ['the format changes', key({}, HITS, [CARD], { bestOf: 3 })],
  ])('is another one when %s', (_what, other) => {
    expect(other).not.toBe(key());
  });
});
