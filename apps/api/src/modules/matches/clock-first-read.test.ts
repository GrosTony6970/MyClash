import { NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { selectsFor, supabaseChain } from '../../common/testing/supabase-chain';
import { BOUT_COLUMNS } from './clock.service';
import {
  BOUT,
  HALTED,
  NOW,
  PRESS,
  press,
  row,
  setup,
  wroteNothing,
} from './clock-late-press.fixtures';

/**
 * The first read of the bout by each clock door (T15 addition 2, ruling 1148). It dropped its
 * error: a blip read as "no such bout", a 404. The pad sends a 404 again, so nothing was lost, but
 * the answer said the bout was gone. A blip is a fault now (a 500, in our words); a bout that is
 * not there is still a 404.
 */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

/** The bout's reads asking `columns` (all, when none is named) answer a blip. */
function boutReadFails(db: ReturnType<typeof setup>['db'], columns?: string) {
  const real = db.service.from;
  db.service.from = vi.fn((table: string) => {
    const chain = real(table);
    if (table !== 'matches') return chain;
    const { select } = chain;
    chain.select = vi.fn((asked: string) =>
      columns === undefined || asked === columns
        ? supabaseChain({ data: null, error: FETCH_FAILED })
        : select(asked),
    ) as never;
    return chain;
  }) as never;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  quietDatabaseLog();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a clock door's first read of the bout", () => {
  it('a press sent at once: a blip is a fault, before any row', async () => {
    const { db, clock } = setup(HALTED);
    boutReadFails(db, BOUT_COLUMNS);

    await expect(clock.clockAction(BOUT, 'resume')).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
    expect(selectsFor(db.from, 'matches')).toEqual([BOUT_COLUMNS]);
    wroteNothing(db);
  });

  it('a press of the queue: a blip is a fault, before any row', async () => {
    const { db, clock } = setup(HALTED);
    boutReadFails(db, BOUT_COLUMNS);

    await expect(clock.latePress(BOUT, 'resume', press('10:05:00'))).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
    wroteNothing(db);
  });

  it('a press sent again, its row saved: a blip is a fault, never "nothing to finish"', async () => {
    // The press's row is the last of the timeline, and its bout write was missed.
    const saved = [...HALTED, row(3, 'resume', '10:05:00', { client_uuid: PRESS })];
    const { db, clock } = setup(saved, { status: 'paused' });
    boutReadFails(db, BOUT_COLUMNS);

    await expect(clock.latePress(BOUT, 'resume', press('10:05:00'))).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
    wroteNothing(db);
  });

  it('a step of a level bout: a blip is a fault, before any row', async () => {
    const { db, clock } = setup(HALTED);
    boutReadFails(db);

    await expect(clock.advanceLevelResolution(BOUT)).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
    wroteNothing(db);
  });

  it('an adjustment of the time: a blip is a fault, before any row', async () => {
    const { db, clock } = setup(HALTED);
    boutReadFails(db, 'id, locked_at');

    await expect(clock.adjustTime(BOUT, 5_000)).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
    expect(selectsFor(db.from, 'matches')).toEqual(['id, locked_at']);
    wroteNothing(db);
  });

  it.each([
    [
      'a press sent at once',
      (c: ReturnType<typeof setup>['clock']) => c.clockAction('gone', 'resume'),
    ],
    [
      'an adjustment of the time',
      (c: ReturnType<typeof setup>['clock']) => c.adjustTime('gone', 5_000),
    ],
  ])('%s: a bout that is not there is still a 404', async (_door, ask) => {
    const { clock } = setup(HALTED);

    await expect(ask(clock)).rejects.toBeInstanceOf(NotFoundException);
  });
});
