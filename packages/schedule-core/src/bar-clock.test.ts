import { describe, expect, it } from 'vitest';
import { barDay, barInstant, poolBarKey } from './bar-clock';

describe('poolBarKey', () => {
  it('parts the rounds of one Tournament, and reads no round as round 1', () => {
    expect(poolBarKey('t-1', 2)).not.toBe(poolBarKey('t-1', 1));
    expect(poolBarKey('t-1', null)).toBe(poolBarKey('t-1', 1));
    expect(poolBarKey('t-1', undefined)).toBe(poolBarKey('t-1', 1));
    expect(poolBarKey('t-2', 1)).not.toBe(poolBarKey('t-1', 1));
  });
});

describe('barDay', () => {
  it('counts calendar days from the first day', () => {
    expect(barDay('2026-11-07', 0)).toBe('2026-11-07');
    expect(barDay('2026-11-07', 2)).toBe('2026-11-09');
  });

  it('is null on a day that is not a date', () => {
    expect(barDay('2026-13-40', 0)).toBeNull();
  });
});

describe('barInstant', () => {
  it("reads 09:00 on the Event's own clock", () => {
    expect(barInstant('2026-11-07', 540, 'America/New_York')).toBe('2026-11-07T14:00:00.000Z');
    expect(barInstant('2026-11-07', 540, 'Europe/Paris')).toBe('2026-11-07T08:00:00.000Z');
    expect(barInstant('2026-11-07', 540, 'Asia/Tokyo')).toBe('2026-11-07T00:00:00.000Z');
  });

  it("puts a minute past midnight on the next day's clock", () => {
    // 1500 = 25:00, so 01:00 Paris on 11-08.
    expect(barInstant('2026-11-07', 1500, 'Europe/Paris')).toBe('2026-11-08T00:00:00.000Z');
  });

  it('is null on a negative minute', () => {
    expect(barInstant('2026-11-07', -30, 'Europe/Paris')).toBeNull();
  });
});
