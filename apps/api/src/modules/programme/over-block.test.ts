import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { overBlockMinutes } from './over-block';

/**
 * S4, ruling 76: Marie draws her Pools. Their bouts need more time than the Pools block Suggest
 * reserved: the draw says by how many minutes. Ten-minute bouts, no gap and no rest unless a case
 * says so, measured as Suggest sizes a block. Nothing is refused, nothing moves.
 */
const EVENT = 'event-1';
// A UUID: the stored sheet's Tournament rows refuse any other id, and a refused sheet answers null.
const T = '00000000-0000-4000-8000-0000000000a1';

const block = (
  phase: string,
  from: string,
  to: string,
  round = 1,
  lice_count = 3,
): SupabaseRow => ({
  lice_count,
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
    tournament_phase_venues: { rows: [] },
    pools: { rows: [{ id: 'pool-1', phase_id: 'p1', sort_order: 0 }] },
    matches: { rows: [poolBout('a1'), poolBout('a2'), poolBout('a3')] },
    ...over,
  });
}
const POOLS = { kind: 'pool', phaseId: 'p1', round: 1 } as const;
/** Two halls: Hall A has pistes 1 and 2, Hall B piste 3. */
const HALLS: SupabaseRow[] = [
  { id: 'l1', event_id: EVENT, venue_id: 'v-a' },
  { id: 'l2', event_id: EVENT, venue_id: 'v-a' },
  { id: 'l3', event_id: EVENT, venue_id: 'v-b' },
];

afterEach(() => vi.restoreAllMocks());

describe('overBlockMinutes (ruling 76)', () => {
  it('three bouts of ten minutes in a block of twenty: ten minutes over', async () => {
    const db = world([block('pool', '09:00', '09:20')]);
    expect(await overBlockMinutes(db.service as never, T, POOLS)).toEqual({ minutes: 10 });
    expect(selectsFor(db.from, 'event_programme_blocks')).toEqual([
      'event_id, start_time, end_time, competition_round, lice_count',
    ]);
  });

  it('counts no more pistes than the block has: Generate lays the bouts on those', async () => {
    // Two Pools of three bouts, two pistes in the hall, and a block the organiser cut to one.
    const twoPools = {
      lices: { rows: HALLS.slice(0, 2) },
      pools: {
        rows: ['pool-1', 'pool-2'].map((id, i) => ({ id, phase_id: 'p1', sort_order: i })),
      },
      matches: {
        rows: ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'].map((id) => ({
          ...poolBout(id),
          pool_id: id < 'b' ? 'pool-1' : 'pool-2',
        })),
      },
    };
    const cut = world([block('pool', '09:00', '09:30', 1, 1)], twoPools);
    expect(await overBlockMinutes(cut.service as never, T, POOLS)).toEqual({ minutes: 30 });
    const both = world([block('pool', '09:00', '09:30', 1, 2)], twoPools);
    expect(await overBlockMinutes(both.service as never, T, POOLS)).toBeNull();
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

  it("a bracket in its own hall is measured on that hall's pistes (C4)", async () => {
    // Hall A has pistes 1 and 2, Hall B piste 3, and the bracket is in Hall B. Two semis (10
    // minutes) and the final round's two bouts (20) on one piste: 60 needed, 15 reserved.
    const db = world([block('bracket', '09:00', '09:10'), block('finals', '10:00', '10:05')], {
      lices: {
        rows: [
          { id: 'l1', event_id: EVENT, venue_id: 'v-a' },
          { id: 'l2', event_id: EVENT, venue_id: 'v-a' },
          { id: 'l3', event_id: EVENT, venue_id: 'v-b' },
        ],
      },
      tournament_phase_venues: {
        rows: [{ tournament_id: T, phase_kind: 'bracket', round: 1, venue_id: 'v-b' }],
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
    expect(over).toEqual({ minutes: 45 });
    expect(selectsFor(db.from, 'lices')).toEqual(['id, name, sort_order, venue_id']);
    expect(filtersFor(db.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
    expect(selectsFor(db.from, 'tournament_phase_venues')).toEqual([
      'tournament_id, phase_kind, round, venue_id',
    ]);
    expect(filtersFor(db.from, 'tournament_phase_venues', 'in')).toEqual([['tournament_id', [T]]]);
  });

  it("a pool round in its own hall is measured on that hall's pistes (C4)", async () => {
    // Two Pools of three bouts in round 2, which is in Hall B (one piste): 60 needed, 30 reserved.
    // On every piste of the Event it would fit.
    const bouts = ['pool-1', 'pool-2'].flatMap((pool) =>
      [1, 2, 3].map((n) => ({ id: `${pool}-${n}`, pool_id: pool, phase_id: 'p1' })),
    );
    const db = world([block('pool', '09:00', '09:30', 2)], {
      lices: { rows: HALLS },
      tournament_phase_venues: {
        rows: [{ tournament_id: T, phase_kind: 'pool', round: 2, venue_id: 'v-b' }],
      },
      pools: {
        rows: [
          { id: 'pool-1', phase_id: 'p1', sort_order: 0 },
          { id: 'pool-2', phase_id: 'p1', sort_order: 1 },
        ],
      },
      matches: { rows: bouts },
    });
    const part = { kind: 'pool', phaseId: 'p1', round: 2 } as const;
    expect(await overBlockMinutes(db.service as never, T, part)).toEqual({ minutes: 30 });
  });

  it("a Swiss phase in its own hall is measured on that hall's pistes (C4)", async () => {
    // 12 bouts on Hall B's one piste: 120 needed, 60 reserved. On three pistes it would fit.
    const db = world([block('swiss', '09:00', '10:00')], {
      lices: { rows: HALLS },
      tournament_phase_venues: {
        rows: [{ tournament_id: T, phase_kind: 'swiss', round: 1, venue_id: 'v-b' }],
      },
    });
    const part = { kind: 'swiss', entrants: 8, roundCount: 3 } as const;
    expect(await overBlockMinutes(db.service as never, T, part)).toEqual({ minutes: 60 });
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
