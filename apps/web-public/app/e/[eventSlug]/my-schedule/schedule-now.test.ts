import { describe, expect, it } from 'vitest';
import { dayNow, type ScheduleItem } from './schedule-now';

/** Where the person is in their day: Saturday 22 May, 14:00. */
const NOW = Date.parse('2027-05-22T14:00:00Z');
const at = (time: string) => `2027-05-22T${time}:00Z`;
const bout = (name: string, time: string | null, status = 'scheduled') =>
  ({
    kind: 'match',
    time: time && at(time),
    data: { roundCode: name, status, scheduledAt: time && at(time), durationMinutes: 10 },
  }) as ScheduleItem;
const duty = (name: string, from: string, to: string) =>
  ({
    kind: 'referee',
    time: at(from),
    data: { roundCode: name, startsAt: at(from), endsAt: at(to) },
  }) as ScheduleItem;
const workshop = (name: string, from: string, to: string, sessionCancelled = false) =>
  ({
    kind: 'workshop',
    time: at(from),
    data: { roundCode: name, sessionStart: at(from), sessionEnd: at(to), sessionCancelled },
  }) as unknown as ScheduleItem;
const other = (name: string, time: string, status: string) =>
  ({ kind: 'poolBout', time: at(time), data: { roundCode: name, status } }) as ScheduleItem;

const names = (items: Iterable<ScheduleItem | null>) =>
  [...items].map((item) => (item?.data as { roundCode: string } | undefined)?.roundCode);
const seen = (items: ScheduleItem[], now = NOW) => {
  const { live, next, finished } = dayNow(items, now, false);
  return { live: names(live), next: names([next])[0], finished: names(finished) };
};

describe('where a person is in their day', () => {
  it('marks what is on, and the first of what is to come, and folds what is over', () => {
    expect(
      seen([
        bout('M1', '09:00', 'completed'),
        duty('duty', '13:00', '15:00'),
        workshop('knife', '10:00', '11:00'),
        bout('M2', '13:50'),
        bout('M3', '16:00'),
      ]),
    ).toEqual({ live: ['duty'], next: 'M2', finished: ['M1', 'knife'] });
  });

  it("never says that another Fighter's bout, or a cancelled session, is the next one", () => {
    const items = [
      other('theirs', '14:10', 'scheduled'),
      workshop('off', '14:30', '15:00', true),
      bout('mine', '15:00'),
    ];
    expect(seen(items)).toEqual({ live: [], next: 'mine', finished: ['off'] });
  });

  it('folds nothing once everything is over: the results are what the page is for', () => {
    const items = [bout('M1', '09:00', 'completed'), duty('duty', '10:00', '11:00')];
    expect(seen(items)).toEqual({ live: [], next: undefined, finished: [] });
  });

  it('marks nothing before the clock is known', () => {
    const items = [duty('duty', '10:00', '11:00'), bout('M2', '15:00')];
    expect(seen(items, 0)).toEqual({ live: [], next: undefined, finished: [] });
  });
});
