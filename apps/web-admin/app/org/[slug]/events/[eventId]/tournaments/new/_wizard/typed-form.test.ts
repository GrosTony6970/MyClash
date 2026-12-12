import { describe, expect, it } from 'vitest';
import { NEW_TOURNAMENT } from '../../_shared/tournament-form';
import { slugify, typedForm } from './typed-form';

const WEAPONS = ['Longsword', 'Sabre'];
const typed = (change: object, before = NEW_TOURNAMENT, weapons: string[] | null = WEAPONS) =>
  typedForm(before, { ...before, ...change }, weapons);

describe('typing in the first step of the wizard', () => {
  it('a name fills the link name and the weapon it names', () => {
    expect(typed({ name: 'Épée & Sabre Open' })).toMatchObject({
      slug: 'epee-sabre-open',
      weapon: 'Sabre',
    });
  });

  it('a name that names no weapon leaves the one filled before', () => {
    const before = { ...NEW_TOURNAMENT, name: 'Sabre', weapon: 'Sabre' };
    expect(typed({ name: 'Open' }, before)).toMatchObject({ slug: 'open', weapon: 'Sabre' });
  });

  it('a weapon picked by hand stays, whatever the name says next', () => {
    const before = { ...NEW_TOURNAMENT, name: 'Open', weapon: 'Longsword' };
    expect(typed({ name: 'Open Sabre' }, before, null).weapon).toBe('Longsword');
  });

  // The old step trimmed the hyphen at each key: "sabre-open" could not be typed.
  it('a link name typed by hand keeps its last hyphen, and is trimmed when it is sent', () => {
    const before = { ...NEW_TOURNAMENT, name: 'Sabre', slug: 'sabre' };
    expect(typed({ slug: 'sabre-' }, before).slug).toBe('sabre-');
    expect(typed({ slug: 'Sabre Open' }, before).slug).toBe('sabre-open');
    expect(slugify('sabre-')).toBe('sabre');
  });

  it('another field changes nothing else', () => {
    const before = { ...NEW_TOURNAMENT, name: 'Sabre', slug: 'my-link', weapon: 'Longsword' };
    expect(typed({ color: 'teal' }, before)).toEqual({ ...before, color: 'teal' });
  });
});
