/**
 * The clock's doors and "You are next" (rulings 1701, 1702): every way a bout is put in play tells the piste
 * that it moved on, and the pad never waits for it.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseRow } from '../../common/testing/supabase-chain';
import { ClockService, type ClockAction } from './clock.service';
import * as F from './clock-late-press.fixtures';

const COPY = 'c0000000-0000-4000-8000-000000000001';

/** A clock over the bout of the late-press tests, with the step beside it. */
function doors(events: SupabaseRow[], bout: SupabaseRow = {}) {
  const setup = F.setup(events, bout);
  const movedOn = vi.fn();
  const clock = new ClockService(
    setup.db as never,
    setup.completion as never,
    { movedOn } as never,
  );
  return { ...setup, clock, movedOn };
}
const WAITS = { status: 'scheduled', started_at: null };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(F.NOW), toFake: ['Date'] });
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a bout put in play moves its piste on', () => {
  const press = F.press('10:00:00');
  const onCopy = { ...press, startedUnder: { rulesId: COPY }, pressedWithoutNetwork: true };
  /** The press is saved, and the write of its bout was lost: the pad sends it again. */
  const saved = (type: string) => [F.row(1, type, '10:00:00', { client_uuid: F.PRESS })];
  const resumed = [
    F.row(1, 'start', '09:59:00'),
    F.row(2, 'halt', '09:59:30'),
    F.row(3, 'resume', '10:00:00', { client_uuid: F.PRESS }),
  ];
  const copies = { ...WAITS, match_rules_id: COPY, earlier_rules_ids: [COPY] };

  it.each<[string, SupabaseRow[], SupabaseRow, (clock: ClockService) => Promise<unknown>]>([
    ['a Start', F.IDLE, WAITS, (clock) => clock.clockAction(F.BOUT, 'start')],
    ['a Resume', F.HALTED, { status: 'paused' }, (clock) => clock.clockAction(F.BOUT, 'resume')],
    [
      'a Start of a completed bout whose clock never ran',
      F.IDLE,
      { status: 'completed' },
      (clock) => clock.clockAction(F.BOUT, 'start'),
    ],
    ['a Start sent late', F.IDLE, WAITS, (clock) => clock.latePress(F.BOUT, 'start', press)],
    [
      "a Start sent late, on the pad's copy of the rules",
      F.IDLE,
      copies,
      (clock) => clock.latePress(F.BOUT, 'start', onCopy),
    ],
    [
      'a Start whose row was saved and whose bout was not',
      saved('start'),
      WAITS,
      (clock) => clock.latePress(F.BOUT, 'start', press),
    ],
    [
      'the same on a copy',
      saved('start'),
      copies,
      (clock) => clock.latePress(F.BOUT, 'start', onCopy),
    ],
    [
      'a Resume whose row was saved and whose bout was not',
      resumed,
      { status: 'paused' },
      (clock) => clock.latePress(F.BOUT, 'resume', press),
    ],
  ])('%s', async (_, events, bout, act) => {
    const { clock, movedOn } = doors(events, bout);

    await act(clock);

    expect(movedOn.mock.calls).toEqual([[F.BOUT]]);
  });
});

describe('what puts nobody next', () => {
  it.each<[ClockAction, SupabaseRow[], SupabaseRow]>([
    ['halt', F.RUNNING, {}],
    ['reopen', F.ENDED, { status: 'completed' }],
    ['reset_clock', F.HALTED, { status: 'paused' }],
  ])('%s', async (action, events, bout) => {
    const { clock, movedOn } = doors(events, bout);

    await clock.clockAction(F.BOUT, action);

    expect(movedOn).not.toHaveBeenCalled();
  });

  it('an End: the completion owner says it, for every way a bout ends', async () => {
    const { clock, movedOn, completion } = doors(F.HALTED, { status: 'paused' });

    await clock.clockAction(F.BOUT, 'end');

    expect(completion.onMatchCompleted).toHaveBeenCalledTimes(1);
    expect(movedOn).not.toHaveBeenCalled();
  });

  it('a Start that lost to a completion: the bout is not in play', async () => {
    const setup = F.setup(F.IDLE, WAITS);
    const movedOn = vi.fn();
    const clock = new ClockService(setup.db as never, undefined, { movedOn } as never);
    // Another tablet completes the bout between this door's read and its write.
    const read = clock.getClockState.bind(clock);
    vi.spyOn(clock, 'getClockState').mockImplementationOnce(async (id) => {
      const state = await read(id);
      setup.bouts[0] = { ...setup.bouts[0]!, status: 'completed' };
      return state;
    });

    await expect(clock.clockAction(F.BOUT, 'start')).rejects.toThrow();

    expect(movedOn).not.toHaveBeenCalled();
  });
});
