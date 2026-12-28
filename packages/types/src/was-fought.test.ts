import { describe, expect, it } from 'vitest';
import { givenUp, wasFought } from './was-fought';

const START = '2026-12-26T10:00:00Z';

describe('givenUp', () => {
  it('is true of a forfeit and a black card alone: a result put by hand is of a bout that was fought', () => {
    const reasons = ['forfeit', 'black_card', 'override', 'first_to_points', 'max_doubles', null];
    expect(reasons.filter(givenUp)).toEqual(['forfeit', 'black_card']);
  });
});

describe('wasFought', () => {
  it('is false only of a bout given up before its Start', () => {
    const fought = (started_at: string | null, end_reason: string | null) =>
      wasFought({ started_at, end_reason });
    expect(fought(null, 'forfeit')).toBe(false);
    expect(fought(null, 'black_card')).toBe(false);
    expect(fought(START, 'forfeit')).toBe(true);
    expect(fought(null, 'override')).toBe(true);
    expect(fought(null, null)).toBe(true);
  });
});
