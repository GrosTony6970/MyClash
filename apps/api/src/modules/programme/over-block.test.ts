import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { overBlockMinutes } from './over-block';

/**
 * S4, ruling 76: Marie draws her Pools. Their bouts need more time than the Pools block Suggest
 * reserved: the draw says by how many minutes. Ten-minute bouts, no gap and no rest unless a case
 * says so, measured as Suggest sizes a block. Nothing is refused, nothing moves.
 */
const EVENT = 'event-1';
// A UUID: the stored sheet's Tournament rows refuse any other id, and a refused sheet answers null.
const T = '00000000-0000-4000-8000-0000000000a1';

const block = (phase: string, from: string, to: string, round = 1): SupabaseRow => ({
  id: `${phase}-${from}`,
  event_id: EVENT,
  competition_id: T,
  competition_phase: phase,
  competition_round: round,
  start_time: `${from}:00`,
  end_time: `${to}:00`,
});
const poolBout = (id: string): SupabaseRow => ({ id, pool_id: 'pool-1', phase_id: 'p1' });
const bracketBout = (id: string, round: number): SupabaseRow => ({
  id,
  phase_id: 'b1',
  bracket_slots: { round },
});

const sheet = (over: SupabaseRow = {}): SupabaseRow => ({
  event_id: EVENT,
  config_json: {
    poolMatchDurationMinutes: 10,
    eliminationMatchDurationMinutes: 10,
    // Longer than an elimination bout: a bracket is measured at both lengths.
    finalsMatchDurationMinutes: 20,
    swissMatchDurationMinutes: 10,
    matchGapSeconds: 0,
    minRestMinutes: 0,
    ...over,
  },
});

function world(blocks: SupabaseRow[], over: Record<string, { rows: SupabaseRow[] }> = {}) {
  return mockSupabase({
    event_programme_blocks: { rows: blocks },
    event_programme_configs: { rows: [sheet()] },
    lices: { rows: [{ id: 'l1', event_id: EVENT }] },
    pools: { rows: [{ id: 'pool-1', phase_id: 'p1', sort_order: 0 }] },
    matches: { rows: [poolBout('a1'), poolBout('a2'), poolBout('a3')] },
    ...over,
  });
}
const POOLS = { kind: 'pool', phaseId: 'p1', round: 1 } as const;

afterEach(() => vi.restoreAllMocks());

describe('overBlockMinutes (ruling 76)', () => {
  it('three bouts of ten minutes in a block of twenty: ten minutes over', async () => {
    const db = world([block('pool', '09:00', '09:20')]);
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toEqual({ minutes: 10 });
    expect(selectsFor(db.from, 'event_programme_blocks')).toEqual([
      'event_id, start_time, end_time, competition_round',
    ]);
  });

  it('they fit: nothing', async () => {
    const db = world([block('pool', '09:00', '09:30')]);
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toBeNull();
  });

  it('no block for the part (no programme yet): nothing', async () => {
    const db = world([block('pool', '09:00', '09:05', 2)]);
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toBeNull();
  });

  it('two blocks of one part are added', async () => {
    const db = world([block('pool', '09:00', '09:10'), block('pool', '10:00', '10:10')]);
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toEqual({ minutes: 10 });
  });

  it("a Pool takes its Tournament's rest in its middle, as Generate lays it", async () => {
    // C3: three bouts of ten minutes and one ten-minute rest after the first: 40 minutes.
    const rested = (over: SupabaseRow) => ({ event_programme_configs: { rows: [sheet(over)] } });
    const db = world([block('pool', '09:00', '09:30')], rested({ minRestMinutes: 10 }));
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toEqual({ minutes: 10 });
    // The Tournament's own rest wins over the Event's: 20 minutes, so 50 needed.
    const own = world(
      [block('pool', '09:00', '09:30')],
      rested({ minRestMinutes: 10, tournaments: [{ tournamentId: T, minRestMinutes: 20 }] }),
    );
    expect(await overBlockMinutes(own.service as never, T, POOLS)).toEqual({ minutes: 20 });
  });

  it('a bracket against its bracket and Finals blocks together, each bout at its own length', async () => {
    // Two semis (10 minutes) and the final round's two bouts (20), on two pistes: 30 needed.
    const db = world([block('bracket', '09:00', '09:10'), block('finals', '10:00', '10:05')], {
      lices: {
        rows: [
          { id: 'l1', event_id: EVENT },
          { id: 'l2', event_id: EVENT },
        ],
      },
      matches: {
        rows: [
          bracketBout('sf1', 1),
          bracketBout('sf2', 1),
          bracketBout('f', 2),
          bracketBout('bronze', 2),
        ],
      },
    });
    const over = await overBlockMinutes(db.service as never, T, { kind: 'bracket', phaseId: 'b1' });
    expect(over).toEqual({ minutes: 15 });
  });

  it('a Swiss phase against its block: ⌊8/2⌋ bouts a round, three rounds', async () => {
    // 12 bouts on one piste: 120 minutes.
    const db = world([block('swiss', '09:00', '11:00')]);
    const fits = await overBlockMinutes(db.service as never, T, {
      kind: 'swiss',
      entrants: 8,
      roundCount: 3,
    });
    expect(fits).toBeNull();
    const short = world([block('swiss', '09:00', '10:30')]);
    expect(
      await overBlockMinutes(short.service as never, T, {
        kind: 'swiss',
        entrants: 8,
        roundCount: 3,
      }),
    ).toEqual({ minutes: 30 });
  });

  it('a read that fails is logged and answers nothing: the draw is never refused', async () => {
    quietFailedCalls();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const db = mockSupabase({
      event_programme_blocks: { data: null, error: { code: '08006', message: 'down' } },
    });
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});
