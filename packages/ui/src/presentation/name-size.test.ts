import { describe, expect, it } from 'vitest';
import { initialsOf, nameSizeOf, splitName, teamNameSizeOf, typeThatFits } from './name-size';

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

/** One text after a colour chip: the chip and the spaces take room, and it has no line of its own. */
describe('teamNameSizeOf', () => {
  it.each([
    ['Lyon', 'hero'],
    ['Lyon Blades', 'hero'],
    ['Dijon Sabres', 'hero'],
    // The last letter has no room beside "Longsword" and its space: that would be a third line.
    ['Lyon Longsword A', 'title'],
    // The chip has no room beside "Salamandre": a third line too.
    ['Salamandre Blades', 'title'],
    ['Les Chevaliers de la Table', 'title'],
    ['Unterschweinsteigerbergers', 'name'],
    [
      'Société des Arts Martiaux Historiques de la Vallée du Rhône et de la Saône, équipe B',
      'name',
    ],
  ])('%s: %s', (name, size) => expect(teamNameSizeOf(name)).toBe(size));
});

describe('typeThatFits', () => {
  it('is the largest type in which each line stays whole', () => {
    expect(typeThatFits(['Anna', 'Verdier'], 21, 1.2)).toBe('text-[1.2em]');
    expect(typeThatFits(['Zoé', word(18)], 21, 1.2)).toBe('text-[0.85em]');
    expect(typeThatFits(['Zoé', word(26)], 21, 1.2)).toBe('text-[0.64em]');
  });

  it('is not larger than the row allows, and never smaller than the last one', () => {
    expect(typeThatFits(['Anna'], 21, 0.85)).toBe('text-[0.85em]');
    expect(typeThatFits([word(90)], 21, 1.2)).toBe('text-[0.5em]');
  });

  it('knows that some letters are wide and some are narrow', () => {
    const typeOf = (line: string) => typeThatFits([line], 17, 1.2);
    expect(typeOf('Marchandise')).toBe('text-[1.2em]');
    expect(typeOf('MARCHANDISE')).toBe('text-[1em]');
    expect(typeOf('Mammowmammm')).toBe('text-[0.85em]');
    expect(typeOf('Рождественс')).toBe('text-[1em]');
    // As many letters as the first one takes a line of, and as many again.
    expect(typeOf('Tilliffitillitrif')).toBe('text-[1.2em]');
  });
});

describe('initialsOf', () => {
  it('is the first letter of each line, in capitals', () => {
    expect(initialsOf('Anna', 'Verdier')).toBe('AV');
    expect(initialsOf('', 'élan')).toBe('É');
    expect(initialsOf(...splitName('Lyon Longsword A'))).toBe('LL');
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
