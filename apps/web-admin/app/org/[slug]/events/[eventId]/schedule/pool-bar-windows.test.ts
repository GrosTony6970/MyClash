import { describe, expect, it } from 'vitest';
import { poolBarWindows } from './pool-bar-windows';
import { poolBarKey } from '@myclash/schedule-core';

/** The Pool-phase bars as instants, on the Event's clock (ruling 414), keyed by Tournament. */

const POOL_BAR = {
  competitionId: 't-ls',
  competitionRound: 1,
  dayIndex: 1,
  startTime: '09:00',
  endTime: '12:00',
};

describe('poolBarWindows', () => {
  it("places a bar on its day, on the Event's clock, keyed by its Tournament and round", () => {
    // Day 1 of an Event that starts on 13 June: 14 June, 09:00–12:00 in New York (UTC−4).
    expect(poolBarWindows([POOL_BAR], '2026-06-13', 'America/New_York')).toEqual(
      new Map([
        [
          poolBarKey('t-ls', 1),
          [
            {
              startMs: Date.parse('2026-06-14T13:00:00.000Z'),
              endMs: Date.parse('2026-06-14T16:00:00.000Z'),
            },
          ],
        ],
      ]),
    );
  });

  it("ends a bar at 24:00 on the next day's midnight", () => {
    const late = { ...POOL_BAR, dayIndex: 0, startTime: '20:00', endTime: '24:00:00' };
    const windows = poolBarWindows([late], '2026-06-13', 'America/New_York').get(
      poolBarKey('t-ls', 1),
    );
    expect(windows?.[0]?.endMs).toBe(Date.parse('2026-06-14T04:00:00.000Z'));
  });

  it("keeps each round's bar apart: round 2's bar is never round 1's", () => {
    const second = { ...POOL_BAR, competitionRound: 2, startTime: '13:30', endTime: '16:00' };
    const windows = poolBarWindows([POOL_BAR, second], '2026-06-13', 'America/New_York');
    expect(windows.get(poolBarKey('t-ls', 1))).toHaveLength(1);
    expect(windows.get(poolBarKey('t-ls', 2))?.[0]?.startMs).toBe(
      Date.parse('2026-06-14T17:30:00.000Z'),
    );
  });

  it('places nothing before the Event is loaded', () => {
    expect(poolBarWindows([POOL_BAR], undefined, 'America/New_York')).toEqual(new Map());
  });
});
