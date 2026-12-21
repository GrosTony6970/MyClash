/**
 * How many assignments somebody's new days would leave outside (slice S8, ruling 1063): asked before the
 * days are written, by the checker's own rule over the real board. Pool A is at 10:00, Pool B too, the
 * Swiss round at 14:00; the bracket bout at 16:00 is over (`assignment-board.crew-writes.fixtures.ts`).
 */
import { describe, expect, it } from 'vitest';
import { OTHERS, POOL_A, SWISS, world } from './assignment-board.crew-writes.fixtures';
import type { AvailabilityDay } from './referee-availability';

const row = (personId: string, on: { match?: string; pool?: string }) => ({
  id: `${personId}-${on.match ?? on.pool}`,
  person_id: personId,
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role: 'table',
  status: 'assigned',
  auto_assigned: false,
  conflicts_jsonb: [],
});
/** Ref: two bouts of Pool A, one of the round, and the bracket bout that is over. */
const assignments = [
  ...['m-1', 'm-3', 's-1', 'semi'].map((match) => row('ref', { match })),
  row('zoe', { pool: 'pool-b' }),
];
const outside = async (days: AvailabilityDay[]) => {
  const { service } = world({ pools: [POOL_A(), SWISS(), ...OTHERS], assignments });
  return Object.fromEntries(await service.dutiesOutsideDays('event-1', new Map([['ref', days]])));
};
const whole = (date: string): AvailabilityDay => ({ date, fromMinute: null, toMinute: null });

describe('the assignments that new days would leave outside', () => {
  it('are counted as the board counts them: a Pool once, and never one that is over', async () => {
    await expect(outside([whole('2026-05-22')])).resolves.toEqual({ ref: 2 });
    const morning = { date: '2026-05-21', fromMinute: 0, toMinute: 11 * 60 };
    await expect(outside([morning])).resolves.toEqual({ ref: 1 });
  });

  it('are none on a day that holds them, and with no day at all: that is every day', async () => {
    await expect(outside([whole('2026-05-21')])).resolves.toEqual({});
    await expect(outside([])).resolves.toEqual({});
  });
});
