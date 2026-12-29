// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markBroadcastsSeen } from './useUnreadBroadcasts';

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.useRealTimers());

it('marks the inbox read up to its newest message, whatever the clock of the phone says', () => {
  vi.useFakeTimers({ now: Date.parse('2031-01-01T00:00:00Z') });
  markBroadcastsSeen([
    { createdAt: '2027-05-22T09:00:00.000Z' },
    { createdAt: '2027-05-22T10:00:00.000Z' },
  ]);
  const [stamp] = Object.values({ ...window.localStorage });
  expect(Number(stamp)).toBe(Date.parse('2027-05-22T10:00:00.000Z'));
});
