import type { OnPiste } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { TranslatorValues } from '../types/translator';
import { onPisteLabel } from './index';

const t = (key: string, values?: TranslatorValues) =>
  values ? `${key} ${JSON.stringify(values)}` : key;
const on = (over: Partial<OnPiste>): OnPiste => ({
  position: 2,
  teamSlotId: 'slot-ben',
  name: 'Ben',
  removed: false,
  ...over,
});

describe('onPisteLabel: who is on the piste for a team', () => {
  it('is the Fighter’s name', () => {
    expect(onPisteLabel(on({}), t)).toBe('Ben');
  });

  it('is "Fighter n" for a number with no named member', () => {
    expect(onPisteLabel(on({ teamSlotId: null, name: null, position: 3 }), t)).toBe(
      'scoring.onPiste.emptySeat {"position":3}',
    );
  });

  // Ruling 1181: the member's row lost its Person; the number stays, the name and the id are gone.
  it('is "Seat n (removed)" for a removed member, never her id', () => {
    const label = onPisteLabel(on({ name: null, removed: true, teamSlotId: 'slot-x' }), t);

    expect(label).toBe('scoring.onPiste.removedSeat {"position":2}');
    expect(label).not.toContain('slot-x');
  });

  it('is "—" before the team’s first line-up', () => {
    expect(onPisteLabel(null, t)).toBe('—');
  });
});
