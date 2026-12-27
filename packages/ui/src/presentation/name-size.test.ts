import { describe, expect, it } from 'vitest';
import { nameSizeOf, splitName } from './name-size';

const word = (letters: number) => `A${'a'.repeat(letters - 1)}`;

describe('nameSizeOf', () => {
  it('sizes a name by its longest word: 10 letters, 18 letters, longer', () => {
    expect(nameSizeOf('Anna', 'Verdier')).toBe('hero');
    expect(nameSizeOf('Anna', 'Montgomery')).toBe('hero');
    expect(nameSizeOf('Anna', 'Bartholomew')).toBe('title');
    expect(nameSizeOf('Anna', word(18))).toBe('title');
    expect(nameSizeOf('Anna', word(19))).toBe('name');
    expect(nameSizeOf(word(26), 'Roux')).toBe('name');
  });

  it('breaks a line at a space and after a hyphen', () => {
    expect(nameSizeOf('Zoé', 'Vandenberg-Lefebvre')).toBe('title');
    expect(nameSizeOf('Zoé', 'Beaumont-Duvivier')).toBe('title');
    // One line of 10 letters: the hyphen and the space take little room.
    expect(nameSizeOf('Jean-Pierre', 'Roux')).toBe('hero');
    expect(nameSizeOf('Maria Anna', 'Roux')).toBe('hero');
  });

  // Three lines of the largest type push the school, the text and the numbers off the screen.
  it('keeps the largest type for a name of two lines', () => {
    expect(nameSizeOf('Maria Anna', 'de la Cruz y Santos')).toBe('title');
    expect(nameSizeOf('', 'Verdier Marchand')).toBe('hero');
    expect(nameSizeOf('', 'Anna Verdier')).toBe('hero');
  });

  it('gives a wide name less: capitals, and the letters that the display face has not', () => {
    expect(nameSizeOf('ANNA', 'MARCHAND')).toBe('hero');
    expect(nameSizeOf('ANNA', 'MONTGOMERY')).toBe('title');
    expect(nameSizeOf('Анна', 'Константин')).toBe('title');
    expect(nameSizeOf('Анна', 'Рождественская')).toBe('title');
  });
});

/** Before the presentation's own read has landed, the name is one text. */
describe('splitName', () => {
  it('puts the first word on the first line', () => {
    expect(splitName('Anna Verdier')).toEqual(['Anna', 'Verdier']);
    expect(splitName('Anna de la Cruz')).toEqual(['Anna', 'de la Cruz']);
  });

  it('is a family name alone when there is one word: no line is empty', () => {
    expect(splitName('Verdier')).toEqual(['', 'Verdier']);
  });
});
