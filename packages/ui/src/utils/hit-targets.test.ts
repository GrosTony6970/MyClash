import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import type { ExchangeRow } from '../types/match-events';
import { buildUnifiedTimeline } from './exchange-timeline';

/** Each hit under the name of its target, where its button had one (ruling 2051). */
describe('the targets in the history', () => {
  const typeOf = (hit: Partial<ExchangeRow>) =>
    buildUnifiedTimeline({
      corrections: [],
      exchanges: [
        {
          id: 'x1',
          sequence: 1,
          type: 'clean',
          voided: false,
          occurredAt: '2027-06-21T10:09:00.000Z',
          scoringSide: 'red',
          scoreDelta: 3,
          ...hit,
        },
      ],
      penalties: [],
      protests: [],
      redName: 'Ana',
      blueName: 'Bo',
      redSideId: 'r',
      blueSideId: 'b',
      t: (key: string) => key,
      config: DEFAULT_SCORING_CONFIG,
    })[0]!.typeLabel;

  it('says the target in the place of "Clean hit", and after "AB"', () => {
    expect(typeOf({ first_strike_target: 'Head' })).toBe('Head');
    expect(
      typeOf({ type: 'afterblow', first_strike_target: 'Head', afterblow_target: 'Limb' }),
    ).toBe('AB Head / Limb');
    expect(typeOf({ type: 'afterblow', first_strike_target: 'Head' })).toBe('AB Head');
    expect(typeOf({ type: 'afterblow', afterblow_target: 'Limb' })).toBe('AB — / Limb');
  });

  it('says what it said before for a hit with no name', () => {
    expect(typeOf({ first_strike_target: null })).toBe('scoring.lice.eventRowClean');
    expect(typeOf({ type: 'afterblow' })).toBe('AB');
  });
});
