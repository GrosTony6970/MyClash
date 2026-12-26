import { describe, expect, it } from 'vitest';
import type { PersonSchedule } from '../persons/public-schedule.service';
import type { MyEventInfo } from './me-events.service';
import { upcomingItems } from './upcoming-items';

/** Anna's day in New York (UTC-4), 6 June 2026, at 14:00. */
const NOW = new Date('2026-06-06T18:00:00Z');
const at = (hour: number, day = 6) => new Date(Date.UTC(2026, 5, day, hour + 4)).toISOString();

const names = (matches: object[], refereeSlots: object[] = []) =>
  upcomingItems(
    { id: 'e-1', slug: 'open', name: 'Open', timezone: 'America/New_York' } as MyEventInfo,
    { matches, refereeSlots } as unknown as PersonSchedule,
    NOW,
    new Set(['late duty']),
  ).map((item) => item.matchId || item.poolName);
const bout = (id: string, status: string, scheduledAt: string | null) => ({
  id,
  status,
  scheduledAt,
});
const duty = (over: object) => ({ matchId: '', poolName: 'Pool A', scheduledAt: null, ...over });

describe('what is still to come', () => {
  it('leaves out the bouts that are over, voided, with no time, or left from an earlier day', () => {
    expect(
      names([
        bout('march', 'completed', '2026-03-14T13:00:00Z'),
        bout('never fought', 'scheduled', at(23, 5)),
        bout('over', 'completed', at(10)),
        bout('voided', 'voided', at(15)),
        bout('no time', 'scheduled', null),
        bout('late', 'scheduled', at(13)),
        bout('halted', 'paused', at(13)),
        bout('running', 'running', at(13)),
        // 22:00 in New York is the 7th in UTC.
        bout('tonight', 'scheduled', at(22)),
        bout('tomorrow', 'scheduled', at(9, 7)),
      ]),
    ).toEqual(['late', 'halted', 'running', 'tonight', 'tomorrow']);
  });

  it("holds a whole Pool's duty, from its first bout to its planned end", () => {
    const [item] = upcomingItems(
      { id: 'e-1', timezone: 'America/New_York' } as MyEventInfo,
      {
        matches: [],
        refereeSlots: [duty({ startsAt: at(13), endsAt: at(15), liceName: 'Piste 2' })],
      } as unknown as PersonSchedule,
      NOW,
      new Set(),
    );
    expect(item).toMatchObject({ kind: 'referee', scheduledAt: at(13), liceName: 'Piste 2' });
  });

  it('leaves out a duty once it has ended, and one with no known end once its day is over', () => {
    expect(
      names(
        [],
        [
          duty({ poolName: 'ended', startsAt: at(12), endsAt: at(14) }),
          duty({ id: 'late duty', poolName: 'late', startsAt: at(12), endsAt: at(14) }),
          duty({ id: 'late duty', poolName: 'never', startsAt: at(12, 5), endsAt: at(14, 5) }),
          duty({ poolName: 'yesterday', startsAt: at(12, 5), endsAt: null }),
          duty({ poolName: 'nothing placed', startsAt: null, endsAt: null }),
          duty({ poolName: 'end not known', startsAt: at(12), endsAt: null }),
          duty({ matchId: 'one bout', scheduledAt: at(16), startsAt: at(16), endsAt: at(17) }),
        ],
      ),
    ).toEqual(['late', 'end not known', 'one bout']);
  });
});
