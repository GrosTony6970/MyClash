import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG, DEFAULT_SCORING_CONFIG } from '@myclash/types';
import type { ExchangeRow, MatchScoreCorrection } from '../types/match-events';
import { buildBoutFlow } from './bout-flow';
import { buildUnifiedTimeline, exchangeOptionLabel } from './exchange-timeline';

/** The head referee adds points to one side, or takes some (ruling 2054): the history and the chart. */
const at = (second: number) => `2026-12-30T10:00:${String(second).padStart(2, '0')}.000Z`;
const hit = (seq: number, over: Partial<ExchangeRow> = {}): ExchangeRow => ({
  id: `x${seq}`,
  sequence: seq,
  type: 'clean',
  voided: false,
  occurredAt: at(seq),
  clockTimeMs: seq * 1_000,
  scoringSide: 'red',
  scoreDelta: 2,
  defenderDelta: null,
  round_number: 1,
  ...over,
});
const correction = (
  seq: number,
  points: number,
  over: Partial<MatchScoreCorrection> = {},
): MatchScoreCorrection => ({
  id: `c${seq}`,
  client_uuid: `uuid-${seq}`,
  match_id: 'm1',
  registration_id: 'anna',
  team_id: null,
  points,
  sequence: seq,
  round_number: 1,
  clock_time_ms: seq * 1_000,
  occurred_at: at(seq),
  voided: false,
  ...over,
});

const SIDES = { redSideId: 'anna', blueSideId: 'ben' };

describe('a score correction in the history', () => {
  const historyOf = (corrections: MatchScoreCorrection[]) =>
    buildUnifiedTimeline({
      exchanges: [hit(1), hit(3)],
      penalties: [],
      corrections,
      protests: [],
      redName: 'Anna',
      blueName: 'Ben',
      ...SIDES,
      t: (key) => key,
      config: DEFAULT_SCORING_CONFIG,
    });

  it('takes its place and its number among the hits, with its points and their sign', () => {
    const [last, given] = historyOf([correction(2, 2)]);
    expect(last).toMatchObject({ kind: 'exchange', number: 3 });
    expect(given).toMatchObject({
      id: 'cor-c2',
      kind: 'correction',
      number: 2,
      side: 'red',
      fighterLabel: 'Anna',
      typeLabel: 'scoring.lice.eventRowCorrection',
      delta: '+2',
      card: null,
      pending: false,
    });
    expect(exchangeOptionLabel(given!)).toBe(
      '#2 · 00:02 · Anna · scoring.lice.eventRowCorrection +2',
    );
  });

  it('names the other side, a team too, and shows points taken with a minus', () => {
    const team = { registration_id: null, team_id: 'ben' };
    expect(historyOf([correction(2, -1, team)])[1]).toMatchObject({ side: 'blue', delta: '-1' });
  });

  it('is not there once voided', () => {
    expect(historyOf([correction(2, 2, { voided: true })]).map(({ kind }) => kind)).toEqual([
      'exchange',
      'exchange',
    ]);
  });
});

describe('a score correction on the chart', () => {
  type Args = Parameters<typeof buildBoutFlow>[0];
  const endOf = (over: Partial<Args>) => {
    const { points } = buildBoutFlow({
      exchanges: [hit(1)],
      penalties: [],
      corrections: [],
      ...SIDES,
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      phaseType: 'pool',
      roundsRun: false,
      ...over,
    });
    const { red, blue } = points.at(-1)!;
    return [red, blue];
  };

  it('ends the line on the score of the bout', () => {
    expect(endOf({ corrections: [correction(2, 2)] })).toEqual([4, 0]);
    expect(endOf({ corrections: [correction(2, -1)] })).toEqual([1, 0]);
    expect(endOf({ corrections: [correction(2, 2, { voided: true })] })).toEqual([2, 0]);
  });

  it('counts on its own side in a bout that counts down', () => {
    const down = {
      ...DEFAULT_MATCH_FORMAT_CONFIG,
      scoringDirection: 'reverse_zero_loses' as const,
    };
    const cap = down.pointCap;
    expect(endOf({ matchFormat: down, corrections: [correction(2, -1)] })).toEqual([
      cap - 1,
      cap - 2,
    ]);
  });

  it('counts in its own round only', () => {
    const second = [correction(2, 3, { round_number: 2 })];
    expect(endOf({ roundsRun: true, currentRound: 1, corrections: second })).toEqual([2, 0]);
    expect(endOf({ roundsRun: true, currentRound: 2, corrections: second })).toEqual([3, 0]);
  });

  it('is wiped with the hits by the doubles limit, one given after it too; a card stays', () => {
    const double = hit(3, { type: 'double', scoringSide: null, scoreDelta: null });
    const wiped = { exchanges: [hit(1), double], endReason: 'max_doubles' };
    expect(endOf({ ...wiped, corrections: [correction(2, 2)] })).toEqual([0, 0]);
    expect(endOf({ ...wiped, corrections: [correction(4, 2)] })).toEqual([0, 0]);
  });
});
