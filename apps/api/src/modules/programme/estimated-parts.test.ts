import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { blockOfRow } from './block-row';
import { drawnParts, isEstimated } from './estimated-parts';

/**
 * Ruling 75: a competition block whose part is not drawn reads "Estimated". Drawn (correction 5):
 * a Pool round once drawn (round 1 always), a Swiss phase or a bracket that exists. A prepared,
 * undrawn round has bouts with no names, and is still estimated.
 */
const EVENT = 'event-1';
const phase = (over: Record<string, unknown>) => ({
  id: `ph-${String(over['type'])}-${String(over['round'] ?? 1)}`,
  tournament_id: 't-1',
  round: null,
  drawn_at: null,
  tournaments: { event_id: EVENT },
  ...over,
});
const block = (over: Record<string, unknown>) =>
  blockOfRow(
    {
      id: 'b1',
      event_id: EVENT,
      day_index: 0,
      sort_order: 0,
      block_type: 'competition',
      label: 'Longsword — Pools',
      competition_id: 't-1',
      competition_phase: 'pool',
      competition_round: 1,
      lice_count: 2,
      start_time: '09:00:00',
      end_time: '11:00:00',
      ...over,
    },
    false,
  );

describe('drawnParts', () => {
  it('reads every phase of the Event once, through its Tournament', async () => {
    const db = mockSupabase({ phases: { rows: [] } });

    await drawnParts(db.service as never, EVENT);

    expect(selectsFor(db.from, 'phases')).toEqual([
      'id, tournament_id, type, round, drawn_at, tournaments!inner(event_id)',
    ]);
    expect(filtersFor(db.from, 'phases', 'eq')).toEqual([['tournaments.event_id', EVENT]]);
  });

  it('round 1 and a drawn round are drawn; a prepared round is not; Swiss and bracket by existing', async () => {
    // Answered as the database would: the filter on the embed is asserted above.
    const db = mockSupabase({
      phases: {
        error: null,
        data: [
          phase({ type: 'pool', round: 1 }),
          phase({ type: 'pool', round: 2, drawn_at: '2026-12-19T12:00:00Z' }),
          phase({ type: 'pool', round: 3 }),
          phase({ type: 'swiss' }),
          phase({ tournament_id: 't-2', type: 'single_elim' }),
        ],
      },
    });

    const drawn = await drawnParts(db.service as never, EVENT);

    expect([...drawn].sort()).toEqual([
      't-1:pool:1',
      't-1:pool:2',
      't-1:swiss:1',
      't-2:bracket:1',
      't-2:finals:1',
    ]);
  });
});

describe('isEstimated', () => {
  const drawn = new Set(['t-1:pool:1', 't-1:bracket:1', 't-1:finals:1']);

  it('a competition block of a part not drawn is estimated; drawn, it is not', () => {
    expect(isEstimated(block({ competition_round: 2 }), drawn)).toBe(true);
    expect(isEstimated(block({}), drawn)).toBe(false);
    expect(isEstimated(block({ competition_phase: 'swiss' }), drawn)).toBe(true);
  });

  it('a Finals block reads the bracket', () => {
    expect(isEstimated(block({ competition_phase: 'finals' }), drawn)).toBe(false);
    expect(isEstimated(block({ competition_id: 't-9', competition_phase: 'finals' }), drawn)).toBe(
      true,
    );
  });

  it('an admin or break bar, or a block whose Tournament was deleted, never is', () => {
    expect(isEstimated(block({ block_type: 'admin', competition_id: null }), new Set())).toBe(
      false,
    );
    expect(isEstimated(block({ block_type: 'break', competition_id: null }), new Set())).toBe(
      false,
    );
    expect(isEstimated(block({ competition_id: null }), new Set())).toBe(false);
  });
});

describe('blockOfRow: the one mapper', () => {
  it('trims the seconds and names the Tournament from its embed', () => {
    const mapped = block({ tournaments: { name: 'Longsword' } });
    expect(mapped).toMatchObject({
      startTime: '09:00',
      endTime: '11:00',
      competitionName: 'Longsword',
      competitionRound: 1,
      estimated: false,
    });
    expect(block({}).competitionName).toBeNull();
  });

  // Review MINOR 7 of S4: round 1 of a two-round format names its round, so the count is read.
  it("reads the pool rounds of its Tournament's format; 1 with none, a damaged one, or no format", () => {
    const rounds = (tournaments: unknown) => block({ tournaments }).competitionRounds;
    const twoRounds = {
      start: 'pools',
      poolRounds: 2,
      ranking: 'last-round',
      cuts: [{ goOn: null, by: 'overall', tiers: null }],
    };
    expect(rounds({ name: 'Longsword', format_json: twoRounds })).toBe(2);
    expect(rounds({ name: 'Longsword', format_json: { poolRounds: 7 } })).toBe(1);
    expect(rounds({ name: 'Longsword', format_json: null })).toBe(1);
    expect(rounds(null)).toBe(1);
  });
});
