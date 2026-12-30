import { describe, expect, it } from 'vitest';
import { rowSide } from './row-side';

describe('rowSide', () => {
  const fighter = (id: string | null | undefined) => ({ registration_id: id, team_id: null });

  it('names the side whose Registration the row carries', () => {
    expect(rowSide(fighter('reg-red'), 'reg-red', 'reg-blue')).toBe('red');
    expect(rowSide(fighter('reg-blue'), 'reg-red', 'reg-blue')).toBe('blue');
    expect(rowSide(fighter('reg-other'), 'reg-red', 'reg-blue')).toBeNull();
  });

  // A side waiting for a Fighter has no key: null is nobody, a row with none included.
  it('gives a row with no side to no side, a side with none included', () => {
    expect(rowSide(fighter(null), null, 'reg-blue')).toBeNull();
    expect(rowSide(fighter(undefined), 'reg-red', null)).toBeNull();
    expect(rowSide(fighter(null), null, null)).toBeNull();
    expect(rowSide(fighter('reg-blue'), null, 'reg-blue')).toBe('blue');
  });
});
