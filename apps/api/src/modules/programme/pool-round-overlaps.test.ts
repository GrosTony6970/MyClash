/**
 * Round 2's Pools bar starts before round 1's ends (`pool-round-overlaps.ts`, call 6).
 */
import { describe, expect, it } from 'vitest';
import {
  poolBarsAfter,
  poolRoundOverlaps,
  poolRoundOverlapWarnings,
  type PoolBarSpan,
} from './pool-round-overlaps';

const NAME: PoolBarSpan['name'] = {
  blockType: 'competition',
  label: null,
  nameKind: null,
  competitionName: 'Longsword',
  competitionPhase: 'pool',
  competitionRound: 2,
  competitionRounds: 2,
};
const bar = (id: string, round: number, start: string, end: string, dayIndex = 0): PoolBarSpan => ({
  id,
  tournamentId: 't-1',
  round,
  dayIndex,
  start,
  end,
  name: NAME,
});

describe('poolRoundOverlaps', () => {
  it('names a round 2 bar that starts before round 1 ends', () => {
    const early = bar('b2', 2, '11:30', '14:00');
    expect(poolRoundOverlaps([bar('b1', 1, '09:00', '12:00'), early])).toEqual([early]);
  });

  it('a bar that starts when the round before ends, or the next day, is fine', () => {
    expect(
      poolRoundOverlaps([bar('b1', 1, '09:00', '12:00'), bar('b2', 2, '12:00', '15:00')]),
    ).toEqual([]);
    expect(
      poolRoundOverlaps([bar('b1', 1, '13:00', '18:00'), bar('b2', 2, '09:00', '12:00', 1)]),
    ).toEqual([]);
  });

  it('reads the last bar of a round split over two bars, and other Tournaments apart', () => {
    const late = bar('b2', 2, '13:30', '16:00');
    const other = { ...bar('x1', 1, '09:00', '17:00'), tournamentId: 't-2' };
    expect(
      poolRoundOverlaps([
        bar('b1a', 1, '09:00', '11:00'),
        bar('b1b', 1, '12:00', '14:00'),
        late,
        other,
      ]),
    ).toEqual([late]);
  });
});

describe('the warning of an overlap', () => {
  it('carries what names the bar, read off its row, for the screen to word', () => {
    const row = (id: string, round: number, start: string, end: string) => ({
      id,
      block_type: 'competition',
      competition_id: 't-1',
      competition_phase: 'pool',
      competition_round: round,
      day_index: 0,
      label: null,
      name_kind: null,
      start_time: `${start}:00`,
      end_time: `${end}:00`,
      tournaments: { name: 'Longsword', format_json: null },
    });
    const bars = poolBarsAfter(
      [row('b1', 1, '09:00', '12:00'), row('b2', 2, '11:30', '14:00')],
      new Map(),
    );
    expect(poolRoundOverlapWarnings(bars)).toMatchObject([
      {
        blockId: 'b2',
        code: 'pool_round_overlaps',
        bar: { competitionName: 'Longsword', competitionPhase: 'pool', competitionRound: 2 },
      },
    ]);
  });
});
