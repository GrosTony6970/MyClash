import { describe, expect, it } from 'vitest';
import { removedProfileCode, removedProfileName } from './removed-profile';

describe('the name in place of an erased person’s', () => {
  it('gives its code back, and no other name does', () => {
    expect(removedProfileCode(removedProfileName('1a2b3c4d'))).toBe('1a2b3c4d');
    for (const name of ['Paul Martin', 'Removed profile', 'Removed profile 1a2b3c4d Martin', '']) {
      expect(removedProfileCode(name)).toBeNull();
    }
  });
});
