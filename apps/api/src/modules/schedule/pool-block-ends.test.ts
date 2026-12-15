import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { barInstant } from '../../common/event-clock';
import type * as EventClock from '../../common/event-clock';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { poolBarKey } from '@myclash/schedule-core';
import { resolvePoolBlocks } from './pool-block-ends';

// The real clock, watched: which owner places a bar is part of what is tested.
vi.mock('../../common/event-clock', async (importOriginal) => {
  const real = await importOriginal<typeof EventClock>();
  return { ...real, barInstant: vi.fn(real.barInstant) };
});
afterEach(() => vi.mocked(barInstant).mockClear());

/**
 * A two-day Event in Paris (UTC+2 in May). The Longsword Pool bar runs 09:00–12:00 on
 * Saturday and 09:00–10:00 on Sunday; a bracket bar and another Tournament's Pool bar sit
 * beside them and must not be read.
 */

const EVENT = 'event-a';

const bar = (over: Record<string, unknown>) => ({
  event_id: EVENT,
  block_type: 'competition',
  competition_phase: 'pool',
  competition_id: 't-long',
  day_index: 0,
  start_time: '09:00:00',
  end_time: '12:00:00',
  ...over,
});

const BARS = [
  bar({}),
  bar({ day_index: 1, end_time: '10:00:00' }),
  bar({ competition_phase: 'bracket', start_time: '14:00:00', end_time: '18:00:00' }),
  bar({ competition_id: 't-sabre', end_time: '17:00:00' }),
  bar({ block_type: 'break', competition_id: null, start_time: '12:00:00', end_time: '13:00:00' }),
];

function db(barsSeed: Parameters<typeof mockSupabase>[0][string] = { rows: BARS }) {
  const supabase = mockSupabase({
    events: { rows: [{ id: EVENT, start_date: '2027-05-22', timezone: 'Europe/Paris' }] },
    event_programme_blocks: barsSeed,
  });
  return { client: supabase.service as unknown as SupabaseClient, supabase };
}

const at = (iso: string) => Date.parse(iso);

describe('resolvePoolBlocks', () => {
  it("reads only the Tournament's Pool bars, as instants on the Event's clock", async () => {
    const { client, supabase } = db();
    const log = { warn: vi.fn() };

    const blocks = await resolvePoolBlocks(client, log, EVENT, ['t-long']);

    expect(blocks).toEqual(
      new Map([
        [
          poolBarKey('t-long', 1),
          [
            { startMs: at('2027-05-22T07:00:00Z'), endMs: at('2027-05-22T10:00:00Z') },
            { startMs: at('2027-05-23T07:00:00Z'), endMs: at('2027-05-23T08:00:00Z') },
          ],
        ],
      ]),
    );
    expect(log.warn).not.toHaveBeenCalled();
    expect(selectsFor(supabase.from, 'event_programme_blocks')).toEqual([
      'competition_id, competition_round, day_index, start_time, end_time',
    ]);
    expect(filtersFor(supabase.from, 'event_programme_blocks', 'eq')).toEqual([
      ['event_id', EVENT],
      ['block_type', 'competition'],
      ['competition_phase', 'pool'],
    ]);
    expect(filtersFor(supabase.from, 'event_programme_blocks', 'in')).toEqual([
      ['competition_id', ['t-long']],
    ]);
  });

  it('keys each pool round of a Tournament apart (0314)', async () => {
    const second = bar({ competition_round: 2, start_time: '13:30:00', end_time: '16:00:00' });
    const { client } = db({ rows: [bar({}), second] });
    const blocks = await resolvePoolBlocks(client, { warn: vi.fn() }, EVENT, ['t-long']);
    expect(blocks.get(poolBarKey('t-long', 1))).toEqual([
      { startMs: at('2027-05-22T07:00:00Z'), endMs: at('2027-05-22T10:00:00Z') },
    ]);
    expect(blocks.get(poolBarKey('t-long', 2))).toEqual([
      { startMs: at('2027-05-22T11:30:00Z'), endMs: at('2027-05-22T14:00:00Z') },
    ]);
  });

  it('reads nothing for no Tournament', async () => {
    const { client, supabase } = db();
    expect(await resolvePoolBlocks(client, { warn: vi.fn() }, EVENT, [])).toEqual(new Map());
    expect(supabase.from).not.toHaveBeenCalled();
  });

  // Ruling 1138: read as "no bar", every Pool would end at its last bout and look free.
  it('fails a failed read in our words, never an empty map', async () => {
    quietFailedCalls();
    const { client } = db({ data: null, error: { message: 'blocks exploded' } });

    const read = resolvePoolBlocks(client, { warn: vi.fn() }, EVENT, ['t-long']);

    await expect(read).rejects.toBeInstanceOf(OwnWordsError);
    await expect(read).rejects.toThrow('the read of event_programme_blocks: no code');
  });

  // Through `barInstant`, the one owner of "a bar → instants", as the programme lays it.
  it('places each edge of a bar through barInstant, by its minute of the day', async () => {
    const { client } = db({ rows: [bar({ start_time: '20:00:00', end_time: '24:00:00' })] });

    const blocks = await resolvePoolBlocks(client, { warn: vi.fn() }, EVENT, ['t-long']);

    expect(blocks.get(poolBarKey('t-long', 1))).toEqual([
      { startMs: at('2027-05-22T18:00:00Z'), endMs: at('2027-05-22T22:00:00Z') },
    ]);
    expect(vi.mocked(barInstant).mock.calls).toEqual([
      ['2027-05-22', 1200, 'Europe/Paris'],
      ['2027-05-22', 1440, 'Europe/Paris'],
    ]);
  });

  it('fails a bar that cannot be placed on the clock with a 400', async () => {
    const { client } = db({ rows: [bar({ start_time: 'nonsense' })] });

    await expect(resolvePoolBlocks(client, { warn: vi.fn() }, EVENT, ['t-long'])).rejects.toThrow(
      new BadRequestException(`A Pool bar of event ${EVENT} on day 0 cannot be placed`),
    );
  });
});
