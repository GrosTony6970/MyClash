import { describe, expect, it } from 'vitest';
import { removedProfileCode, removedProfileName } from './removed-profile';

describe('the name in place of an erased person’s', () => {
  it('reads the same in every language (ruling 1086)', () => {
    expect(removedProfileName('1a2b3c4d')).toBe('Anonym. 1a2b3c4d');
  });

  it('gives its code back, and no other name does', () => {
    expect(removedProfileCode(removedProfileName('1a2b3c4d'))).toBe('1a2b3c4d');
    for (const name of [
      'Paul Martin',
      'Anonym.',
      'Anonym 1a2b3c4d',
      'Anonyme 1a2b3c4d',
      'Anonym. 1a2b3c4d Martin',
      '',
    ]) {
      expect(removedProfileCode(name)).toBeNull();
    }
  });
});
