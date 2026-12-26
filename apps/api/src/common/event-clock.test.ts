import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventZone, readEventClock, readEventDays } from './event-clock';
import { OwnWordsError } from './log-reason';
import { mockSupabase, selectsFor, type TableSeed } from './testing/supabase-chain';
import { quietFailedCalls } from './testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

describe('eventZone', () => {
  it('keeps an IANA zone', () => {
    expect(eventZone('America/New_York')).toEqual({ zone: 'America/New_York', unknownZone: false });
  });

  // Luxon reads the last three as the SERVER's zone, which is the bug the guard exists to stop.
  for (const stored of ['Mars/Olympus', undefined, null, 'local']) {
    it(`reads ${JSON.stringify(stored)} as the default zone, and says so`, () => {
      expect(eventZone(stored)).toEqual({ zone: 'Europe/Paris', unknownZone: true });
    });
  }
});

describe('readEventClock', () => {
  const EVENT = 'event-1';

  function read(seed: TableSeed) {
    const supabase = mockSupabase({ events: seed });
    const logger = { warn: vi.fn() };
    const run = () => readEventClock(supabase.service as unknown as SupabaseClient, EVENT, logger);
    return { supabase, logger, run };
  }

  const row = (over: Record<string, unknown>) => ({
    rows: [{ id: EVENT, start_date: '2026-11-07', timezone: 'America/New_York', ...over }],
  });

  it("returns the Event's first day and zone, and reads both columns", async () => {
    const { supabase, logger, run } = read(row({}));

    await expect(run()).resolves.toEqual({ firstDay: '2026-11-07', zone: 'America/New_York' });
    expect(selectsFor(supabase.from, 'events')).toEqual(['start_date, timezone']);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads an unknown zone as the default, and warns once naming the Event and the zone', async () => {
    const { logger, run } = read(row({ timezone: 'Mars/Olympus' }));

    await expect(run()).resolves.toEqual({ firstDay: '2026-11-07', zone: 'Europe/Paris' });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const message = String(logger.warn.mock.calls[0]?.[0]);
    expect(message).toContain(EVENT);
    expect(message).toContain('"Mars/Olympus"');
  });

  it('is a 404 when there is no such Event', async () => {
    const { run } = read({ rows: [] });
    await expect(run()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('is a fault in our words when the read fails, never the database’s text', async () => {
    const { run } = read({ data: null, error: { message: 'events exploded' } });
    await expect(run()).rejects.toThrow(OwnWordsError);
    await expect(run()).rejects.toThrow('the read of events: no code');
  });

  for (const startDate of ['next spring', null]) {
    it(`is a 400 quoting the first day when it is ${JSON.stringify(startDate)}`, async () => {
      const { run } = read(row({ start_date: startDate }));
      await expect(run()).rejects.toThrow(BadRequestException);
      await expect(run()).rejects.toThrow(String(startDate));
    });
  }
});

describe('readEventDays', () => {
  const daysOf = (row: Record<string, unknown>) =>
    readEventDays(mockSupabase({ events: { rows: [{ id: 'e', ...row }] } }).service as never, 'e');

  it.each([
    ['a week-end', '2026-06-06', '2026-06-07', 2],
    ['one day', '2026-06-06', '2026-06-06', 1],
    ['no last day', '2026-06-06', null, 1],
    ['a last day before the first', '2026-06-06', '2026-06-01', 1],
    ['a last day typed wrong', '2026-06-06', '9999-12-31', 2_912_287],
    ['a stored instant', '2026-06-06T00:00:00+00:00', '2026-06-08T00:00:00+00:00', 3],
  ])('%s', async (_, start_date, end_date, days) => {
    expect(await daysOf({ start_date, end_date })).toBe(days);
  });
});
