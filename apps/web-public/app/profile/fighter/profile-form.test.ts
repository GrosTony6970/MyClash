import { describe, expect, it } from 'vitest';
import { formFromProfile } from './profile-form';

const asIs = (iso: string) => iso;

// Every save of the profile page sends `genderCategory` from this form, so a
// fill that drops her value would erase it at her next save.
describe('formFromProfile — the gender fill', () => {
  it('fills the gender she chose', () => {
    expect(formFromProfile({ id: 'p1', gender_category: 'woman' }, asIs).gender).toBe('woman');
  });

  it('fills nothing when she said nothing', () => {
    expect(formFromProfile({ id: 'p1', gender_category: null }, asIs).gender).toBe('');
  });

  it('fills nothing when the profile carries no gender key', () => {
    expect(formFromProfile({ id: 'p1' }, asIs).gender).toBe('');
  });
});
