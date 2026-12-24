/**
 * The step behind "You are next" (`next-on-piste.service.ts`): called too often, at once, for many bouts, or
 * while the database is down. Who is told, and when, is `next-on-piste.service.test.ts`'s.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { quietFailedCalls } from '../common/testing/quiet-failed-calls';
import { filtersFor, queriedTables, selectsFor } from '../common/testing/supabase-chain';
import { at, boutRow } from './alert-at-piste.fixtures';
import { EARLY, pisteDay } from './next-on-piste.fixtures';

let warn: MockInstance<Logger['warn']>;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at('07:00')), toFake: ['Date'] });
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the step', () => {
  it('two at once queue one message each, and one more finds it waiting', async () => {
    const day = pisteDay(EARLY());
    await day.until('10:24');
    Object.assign(day.bout('m3'), { status: 'running', started_at: at('10:24') });
    await Promise.all([day.step.tellNextOf(['m3']), day.step.tellNextOf(['m3'])]);
    await day.step.tellNextOf(['m3']);
    await day.until('10:30');

    expect(day.read).toHaveLength(2);
  });

  it('looks at a piste once, however many of its bouts are named, and asks for the ids in pieces', async () => {
    const day = pisteDay(EARLY());
    await day.until('10:24');
    const ids = Array.from({ length: 201 }, (_, n) => `m${n + 1}`);
    await day.step.tellNextOf(ids);

    // Then the duties of the next bout ask for that bout.
    const asked = filtersFor(day.db.from, 'matches', 'in').slice(0, 2);
    expect(asked.map(([column, values]) => [column, (values as string[]).length])).toEqual([
      ['id', 200],
      ['id', 1],
    ]);
    expect(selectsFor(day.db.from, 'matches')[0]).toBe('lice_id, lices(name,events(timezone))');
    expect(filtersFor(day.db.from, 'matches', 'eq')).toEqual([['lice_id', 'piste-2']]);
  });

  it('each piste of the bouts it is given: a Fighter who goes out forfeits on two', async () => {
    const there = {
      lice_id: 'piste-4',
      lices: { name: 'Piste 4', events: { timezone: 'Europe/Paris' } },
    };
    const day = pisteDay([
      boutRow('m1', '10:00', { status: 'completed' }),
      boutRow('m2', '10:10', { status: 'completed', started_at: null }),
      boutRow('m3', '10:20'),
      boutRow('m7', '10:00', { status: 'completed', ...there }),
      boutRow('m8', '10:10', { status: 'completed', started_at: null, ...there }),
      boutRow('m9', '10:20', there),
    ]);
    await day.until('10:12');
    await day.step.tellNextOf(['m2', 'm8']);
    await day.until('10:13');

    expect(day.read.map(([, who]) => who).sort()).toEqual([
      'm3-blue',
      'm3-red',
      'm9-blue',
      'm9-red',
    ]);
  });

  it('a bout on no piste asks for no queue', async () => {
    const day = pisteDay([boutRow('m1', '10:00', { lice_id: null, lices: null })]);
    await day.step.tellNextOf(['m1']);

    expect(queriedTables(day.db.from)).toEqual(['matches']);
  });

  it('is started by who moved the piste, and nobody waits for it', async () => {
    const day = pisteDay(EARLY());
    await day.until('10:24');
    Object.assign(day.bout('m3'), { status: 'running', started_at: at('10:24') });

    expect(day.step.movedOn('m2', 'm3')).toBeUndefined();

    expect(day.queue.add).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(day.queue.add).toHaveBeenCalledTimes(2));
    expect(filtersFor(day.db.from, 'matches', 'in')[0]).toEqual(['id', ['m2', 'm3']]);
  });

  it('a read that fails after who moved the piste has gone on is logged too', async () => {
    const day = pisteDay(EARLY(), { matches: { error: { message: 'timeout' } } });

    day.step.movedOn('m3');

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
  });

  it.each([
    // The Fighters' accounts, then the names for who follows them: one table, two reads.
    ['registrations', 2],
    ['persons', 1],
    ['follows', 1],
  ])('a read of %s that fails says so', async (table, reads) => {
    quietFailedCalls();
    const day = pisteDay(EARLY(), { [table]: { error: { message: 'timeout' } } });
    await day.start('10:24', 'm3');

    expect(day.queue.add).toHaveBeenCalledTimes(table === 'follows' ? 2 : 0);
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual(
      Array.from({ length: reads }, () => expect.stringContaining('alerts stay as they were')),
    );
  });

  it('a read that fails is logged, and never thrown at the pad', async () => {
    const day = pisteDay(EARLY(), { matches: { error: { message: 'timeout' } } });

    await expect(day.step.tellNextOf(['m3'])).resolves.toBeUndefined();

    expect(warn.mock.calls[0]?.[0]).toMatch(/^Who is next was not told for m3: /);
  });
});
