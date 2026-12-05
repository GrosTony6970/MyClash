/**
 * Which closed rounds the official closed, so they never reopen (slice 6, call 12).
 *
 * One owner for the server (`roundShouldReopen`) and the offline pad (`pad-series.ts`). Before
 * slice 6 each held its own copy: "no reason, or `time_limit`". Every reason of today answers as
 * it did; only `duel_lost` is new.
 */
import { describe, expect, it } from 'vitest';
import { closedByTheOfficial } from './index';

describe('closedByTheOfficial', () => {
  // "End round" on time writes `time_limit`; a row with no reason is read as the official's.
  it.each([null, undefined, 'time_limit'])('is a round "End round" closed (%j)', (reason) => {
    expect(closedByTheOfficial(reason)).toBe(true);
  });

  it('is a duel the official gave to the other team: "Duel lost"', () => {
    expect(closedByTheOfficial('duel_lost')).toBe(true);
  });

  // Each round the engine closed by itself goes back in play when its sheet no longer ends it.
  it.each([
    'first_to_points',
    'venue_limit',
    'team_out',
    'max_doubles',
    'max_doubles_draw',
    'max_doubles_result_stands',
    'rounds_spent',
    'a reason of tomorrow',
    '',
    0,
    false,
  ])('is not a round the engine closed by itself (%j)', (reason) => {
    expect(closedByTheOfficial(reason)).toBe(false);
  });
});
