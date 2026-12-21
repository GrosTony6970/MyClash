import { describe, expect, it } from 'vitest';
import { dutyWhen, sessionWhen } from './session-when';

describe('when a session starts, as a notice says it', () => {
  it("says the start on the Event's clock, in each language", () => {
    // Saturday 14 November 2026, 13:00 UTC = 14:00 in Paris.
    expect(sessionWhen('2026-11-14T13:00:00Z', 'Europe/Paris')).toEqual({
      fr: 'sam. 14 nov., 14:00',
      en: 'Sat 14 Nov, 14:00',
    });
    expect(sessionWhen('2026-11-14T13:00:00Z', 'America/New_York')?.en).toBe('Sat 14 Nov, 08:00');
  });

  it('says nothing for a session with no start', () => {
    expect(sessionWhen(null, 'Europe/Paris')).toBeNull();
  });
});

/**
 * Controller ruling K7. New York, 1 November 2026: 01:59 of summer time is followed by 01:00 of winter time,
 * so 01:50 comes twice. A move from the first to the second says the zone's offset.
 */
describe('a start the clock reads as where it was', () => {
  const SUMMER = '2026-11-01T01:50:00-04:00';
  const WINTER = '2026-11-01T01:50:00-05:00';
  const NY = 'America/New_York';

  it('says the offset of the zone, in each language, for a session and for a duty', () => {
    expect(sessionWhen(WINTER, NY, SUMMER)).toEqual({
      fr: 'dim. 1 nov., 01:50 UTC−5',
      en: 'Sun 1 Nov, 01:50 GMT-5',
    });
    expect(dutyWhen(WINTER, NY, { was: SUMMER, now: '2026-11-01T05:00:00Z' })).toEqual({
      when: { fr: '01:50 UTC−5', en: '01:50 GMT-5' },
      withDay: false,
    });
  });

  it('says none when the clock reads another time, or the same instant', () => {
    expect(sessionWhen(WINTER, NY, '2026-11-01T01:00:00-05:00')?.en).toBe('Sun 1 Nov, 01:50');
    expect(sessionWhen(WINTER, NY, '2026-11-01T06:50:00Z')?.en).toBe('Sun 1 Nov, 01:50');
    expect(sessionWhen(WINTER, NY)?.en).toBe('Sun 1 Nov, 01:50');
    const now = '2026-11-01T05:00:00Z';
    expect(dutyWhen(WINTER, NY, { was: null, now }).when.en).toBe('01:50');
  });
});
