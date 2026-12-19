import { describe, expect, it } from 'vitest';
import { EVENT_SLUG_MAX, eventSlugFromName, eventSlugWithSuffix } from './event-slug';

describe('eventSlugFromName', () => {
  it('drops accents and lowercases', () => {
    expect(eventSlugFromName('Tournoi de Lyon Épée Été')).toBe('tournoi-de-lyon-epee-ete');
  });

  it('makes one hyphen of each run of spaces and punctuation', () => {
    expect(eventSlugFromName('Lyon   Open — 2027 (FR)!')).toBe('lyon-open-2027-fr');
  });

  it('leaves no hyphen at either end', () => {
    expect(eventSlugFromName('  --Open 2027--  ')).toBe('open-2027');
  });

  it('keeps digits and the letters a to z only', () => {
    expect(eventSlugFromName('Open_2027 #3')).toBe('open-2027-3');
  });

  it('cuts at the schema cap', () => {
    const slug = eventSlugFromName('a'.repeat(150));
    expect(slug).toHaveLength(EVENT_SLUG_MAX);
    expect(EVENT_SLUG_MAX).toBe(100);
  });

  it('trims a hyphen the cut left at the end', () => {
    // 99 letters, then a space that becomes the 100th character.
    const slug = eventSlugFromName(`${'a'.repeat(99)} bcd`);
    expect(slug).toBe('a'.repeat(99));
  });

  it('gives an empty address for a name with no letter or digit', () => {
    expect(eventSlugFromName('— !? —')).toBe('');
    expect(eventSlugFromName('')).toBe('');
  });
});

describe('eventSlugWithSuffix', () => {
  it('joins the address and the suffix with a hyphen', () => {
    expect(eventSlugWithSuffix('open-2027', 'lyon-hema')).toBe('open-2027-lyon-hema');
  });

  it('cuts the address, never the suffix, to stay within the cap', () => {
    const slug = eventSlugWithSuffix('a'.repeat(EVENT_SLUG_MAX), 'restored-1a2b3c4d');
    expect(slug).toHaveLength(EVENT_SLUG_MAX);
    expect(slug.endsWith('a-restored-1a2b3c4d')).toBe(true);
  });

  it('trims a hyphen the cut left at the end of the address', () => {
    // Room for 98 before "-2": 97 letters and the hyphen after them.
    const slug = eventSlugWithSuffix(`${'a'.repeat(97)}-bcd`, '2');
    expect(slug).toBe(`${'a'.repeat(97)}-2`);
  });

  it('gives the suffix alone for an empty address', () => {
    expect(eventSlugWithSuffix('', 'restored-1a2b3c4d')).toBe('restored-1a2b3c4d');
  });
});
