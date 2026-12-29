import { describe, expect, it } from 'vitest';
import type { Exchange } from '../domain';
import type { ScoringUnit } from '../match-format';
import { countHits } from './hit-count';

const BOUT = { redSideId: 'r' };
const NONE = { hitsFor: 0, hitsAgainst: 0 };

function exchange(over: Partial<Exchange>): Exchange {
  return {
    id: 'x-1',
    clientUuid: 'x-1',
    matchId: 'm-1',
    sequence: 1,
    type: 'clean',
    occurredAt: '2026-12-29T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: 2,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    ...over,
  };
}

const both = (over: Partial<Exchange>, unit: ScoringUnit = 'points') => ({
  red: countHits('r', BOUT, [exchange(over)], unit),
  blue: countHits('b', BOUT, [exchange(over)], unit),
});

const RED_STRUCK = {
  red: { hitsFor: 1, hitsAgainst: 0 },
  blue: { hitsFor: 0, hitsAgainst: 1 },
};

describe('countHits', () => {
  it('counts a clean hit once, whatever its target is worth', () => {
    expect(both({ firstStrikeValue: 2 })).toEqual(RED_STRUCK);
  });

  it('counts an afterblow exchange for the fighter who struck first', () => {
    expect(both({ type: 'afterblow', afterblowValue: 1 })).toEqual(RED_STRUCK);
  });

  it('counts no afterblow in venues, where it is worth nothing', () => {
    expect(both({ type: 'afterblow', afterblowValue: 1 }, 'venues')).toEqual({
      red: NONE,
      blue: NONE,
    });
  });

  it('counts a clean hit in venues', () => {
    expect(both({}, 'venues')).toEqual(RED_STRUCK);
  });

  it.each([
    ['a double', { type: 'double', firstStrikerColor: null }],
    ['a double that names a striker', { type: 'double' }],
    ['a no exchange', { type: 'no_exchange' }],
    ['a voided hit', { voided: true }],
    ['a hit with no striker', { firstStrikerColor: null }],
  ] satisfies Array<[string, Partial<Exchange>]>)('counts %s for nobody', (_name, over) => {
    expect(both(over)).toEqual({ red: NONE, blue: NONE });
  });

  it('adds up the exchanges of a bout', () => {
    const exchanges = [
      exchange({}),
      exchange({}),
      exchange({ firstStrikerColor: 'blue', type: 'afterblow', afterblowValue: 1 }),
    ];
    expect(countHits('r', BOUT, exchanges, 'points')).toEqual({ hitsFor: 2, hitsAgainst: 1 });
    expect(countHits('b', BOUT, exchanges, 'points')).toEqual({ hitsFor: 1, hitsAgainst: 2 });
  });
});
