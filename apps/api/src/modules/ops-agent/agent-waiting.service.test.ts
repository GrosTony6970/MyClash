import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAITING_LISTS } from '../admin/waiting-work.service';
import { AgentWaitingService } from './agent-waiting.service';
import { maskWaiting } from './mask-waiting';

// Ops dashboard slice 7: who waits for a decision, as numbers and dates. A list that was not read is
// null, never 0: "nobody waits" is the one thing the page must not say by accident.

const NOW = new Date('2026-12-23T05:05:00.000Z');
const LISTS = WAITING_LISTS.map((id, n) => ({
  id,
  count: n,
  oldest: n === 0 ? null : '2026-12-18T09:00:00.000Z',
  late: 0,
}));

describe('maskWaiting', () => {
  it('passes the ten lists, when they were read, and what "late" means', () => {
    expect(maskWaiting(LISTS, NOW)).toEqual({
      generatedAt: '2026-12-23T05:05:00.000Z',
      lateAfterDays: 3,
      lists: LISTS,
    });
  });

  it('passes no field it does not name, and no list', () => {
    const more = [
      ...LISTS.map((list) => ({ ...list, name: 'marker-name', reason: 'marker-reason' })),
      { id: 'marker-list', count: 1, oldest: null, late: null },
    ];
    expect(maskWaiting(more, NOW)).toEqual(maskWaiting(LISTS, NOW));
  });

  it.each([-1, 0.5, '3', null, undefined])('a count of %s is not read, dates included', (count) => {
    const lists = LISTS.map((list) => (list.id === 'clubs' ? { ...list, count } : list));
    expect(maskWaiting(lists, NOW).lists[2]).toEqual({
      id: 'clubs',
      count: null,
      oldest: null,
      late: null,
    });
  });

  it('a list that is missing is not read, and keeps its place', () => {
    const answer = maskWaiting(LISTS.slice(1), NOW);
    expect(answer.lists.map((list) => list.id)).toEqual([...WAITING_LISTS]);
    expect(answer.lists[0]).toEqual({ id: 'deletions', count: null, oldest: null, late: null });
  });
});

describe('AgentWaitingService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function build(roles: () => Promise<unknown>) {
    const steps: unknown[][] = [];
    const chain = {
      select: (...args: unknown[]) => (steps.push(['select', ...args]), chain),
      eq: (...args: unknown[]) => (steps.push(['eq', ...args]), chain),
      abortSignal: () => roles(),
    };
    const from = (...args: unknown[]) => (steps.push(['from', ...args]), chain);
    const read = vi.fn().mockResolvedValue(LISTS);
    const service = new AgentWaitingService({ service: { from } } as never, { read } as never);
    return { service, read, steps };
  }

  it('names every super admin as a reader, and counts who is late now', async () => {
    const { service, read, steps } = build(() =>
      Promise.resolve({ data: [{ user_id: 'root' }, { user_id: 'other' }], error: null }),
    );
    await expect(service.read(NOW)).resolves.toEqual(maskWaiting(LISTS, NOW));
    expect(steps).toEqual([
      ['from', 'platform_roles'],
      ['select', 'user_id'],
      ['eq', 'role', 'super_admin'],
    ]);
    expect(read.mock.calls).toEqual([[WAITING_LISTS, { callers: ['root', 'other'], lateAt: NOW }]]);
  });

  it.each([
    ['refused', () => Promise.resolve({ data: null, error: { code: '42501' } })],
    ['empty', () => Promise.resolve({ data: [], error: null })],
  ])('names nobody when that read is %s, and still reads the lists', async (_name, roles) => {
    const { service, read } = build(roles);
    await expect(service.read(NOW)).resolves.toMatchObject({ lateAfterDays: 3 });
    expect(read.mock.calls[0]![1]).toEqual({ callers: [], lateAt: NOW });
  });

  it('gives up on that read at 10 seconds', async () => {
    vi.useFakeTimers();
    const { service, read } = build(() => new Promise(() => undefined));
    const answer = service.read(NOW);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toMatchObject({ lateAfterDays: 3 });
    expect(read.mock.calls[0]![1]).toEqual({ callers: [], lateAt: NOW });
  });
});
