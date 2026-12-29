import { describe, expect, it } from 'vitest';
import { boardPresenting } from './piste-next';

/**
 * The board of a piste whose final is on the big screen (ruling 1840). It is Sunday, and Saturday's last bout was
 * left halted: it is no bout to come, so it is not next on the TV.
 */
const today = { day: '2026-08-09', zone: 'Europe/Paris', nowIso: '2026-08-09T14:00:00.000Z' };
const row = (id: string, status: string, scheduled_at: string) => ({
  id,
  status,
  scheduled_at,
  started_at: status === 'scheduled' ? null : scheduled_at,
  updated_at: scheduled_at,
  match_number_label: id,
});
const final = row('final', 'scheduled', '2026-08-09T15:00:00Z');
const bronze = row('bronze', 'scheduled', '2026-08-09T14:30:00Z');
const leftHalted = row('left-halted', 'paused', '2026-08-08T17:00:00Z');

const boardOf = (...bouts: ReturnType<typeof row>[]) => {
  const { current, queue } = boardPresenting(final, bouts, [], today);
  return { current: current.id, queue: queue.map(({ id }) => id) };
};

describe('the board of a piste that presents a bout', () => {
  it('has the presented bout first, then the one it went before', () => {
    expect(boardOf(bronze, final)).toEqual({ current: 'final', queue: ['bronze'] });
  });

  it('leaves out a bout halted on another day', () => {
    expect(boardOf(leftHalted, final)).toEqual({ current: 'final', queue: [] });
    expect(boardOf(leftHalted, bronze, final)).toEqual({ current: 'final', queue: ['bronze'] });
  });
});
