/**
 * A clock reading below 0 is sent as 0:00 (ruling 1293). Online, the official taps Start, then
 * Pause within the Start's round trip, then "no exchange": the clock on screen folds the server's
 * time of the Start with the tablet's time of the Pause, and reads -10 ms. The server refuses a
 * time below 0, so the row was held and the bout waited behind it. Overtime keeps its time.
 */
import 'fake-indexeddb/auto';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { beforeEach, describe, expect, it } from 'vitest';
import { enqueue } from './outbox';
import { pendingRowsForMatch } from './pending-events';
import { clockOnWire } from './clock-on-wire';
import { SyncEngine } from './sync';
import { API_URL, BOUT, clearStore, mockServer } from './sync.press.fixtures';

beforeEach(clearStore);

const AT = '2026-12-03T10:00:00.000Z';
const SIDE = { kind: 'registration', id: 'reg-1' } as const;

/** The clock time each write carried, by its door. */
async function sentTimes(clockTimeMs: number | null): Promise<Record<string, unknown>> {
  const base = { matchId: 'm1', occurredAt: AT, bout: BOUT, clockTimeMs };
  await enqueue({ ...base, clientUuid: 'hit', sequence: 1, type: 'no_exchange' });
  await enqueue({
    ...base,
    clientUuid: 'card',
    sequence: 2,
    kind: 'penalty',
    side: SIDE,
    directCard: 'yellow',
    reason: 'Excessive force',
  });
  await enqueue({ ...base, clientUuid: 'protest', sequence: 3, kind: 'protest', side: SIDE });
  const server = mockServer();

  await new SyncEngine(API_URL).drain();

  return Object.fromEntries(
    server.calls.map((call, at) => [call, server.bodies[at]!['clockTimeMs']]),
  );
}

describe('the clock time a hit, a card and a protest carry', () => {
  it('a reading of -10 ms is sent as 0:00, by all three', async () => {
    expect(await sentTimes(-10)).toEqual({
      'exchanges m1': 0,
      'penalties m1': 0,
      'protests m1': 0,
    });
  });

  it('a reading of 3:05 in a bout of 3:00 keeps its 3:05: overtime has no bound', async () => {
    expect(await sentTimes(185_000)).toEqual({
      'exchanges m1': 185_000,
      'penalties m1': 185_000,
      'protests m1': 185_000,
    });
  });

  it('no clock stays no clock', async () => {
    expect(await sentTimes(null)).toEqual({
      'exchanges m1': null,
      'penalties m1': null,
      'protests m1': null,
    });
  });

  it('one rule: 0 stays 0, and a row queued with no field goes with null', () => {
    expect(clockOnWire({ clockTimeMs: 0 })).toBe(0);
    expect(clockOnWire({})).toBeNull();
  });
});

describe('the tablet’s own line of a row that waits', () => {
  /** The clock time the line shows of a hit, a card and a protest read at `clockTimeMs`. */
  function shownTimes(clockTimeMs: number) {
    const base = { matchId: 'm1', occurredAt: AT, clockTimeMs, createdAt: 0, attempts: 0 };
    const pending = pendingRowsForMatch({
      entries: [
        { ...base, clientUuid: 'hit', sequence: 1, type: 'no_exchange' },
        { ...base, clientUuid: 'card', sequence: 2, kind: 'penalty', directCard: 'yellow' },
        { ...base, clientUuid: 'protest', sequence: 3, kind: 'protest' },
      ],
      config: DEFAULT_SCORING_CONFIG,
      scoringUnit: 'points',
      serverExchanges: [],
      serverPenalties: [],
      serverCorrections: [],
      serverProtests: [],
    });
    return {
      hit: pending.exchanges[0]?.clockTimeMs,
      card: pending.penalties[0]?.clock_time_ms,
      protest: pending.protests[0]?.clock_time_ms,
    };
  }

  it('shows the time it will be sent with: -10 ms as 0:00, 3:05 as 3:05', () => {
    expect(shownTimes(-10)).toEqual({ hit: 0, card: 0, protest: 0 });
    expect(shownTimes(185_000)).toEqual({ hit: 185_000, card: 185_000, protest: 185_000 });
  });
});
