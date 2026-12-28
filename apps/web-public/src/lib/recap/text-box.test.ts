import { describe, expect, it } from 'vitest';
import { fitText, fitWhole, type TextBox } from './text-box';

/** A face whose every letter is half as wide as the type is high. */
const widthOf = (text: string, size: number) => ([...text].length * size) / 2;
const box = (over: Partial<TextBox> = {}): TextBox => ({
  width: 400,
  lines: 2,
  size: 40,
  least: 20,
  ...over,
});
const expectInside = (lines: string[], size: number, { width }: TextBox) => {
  for (const line of lines) expect(widthOf(line, size)).toBeLessThanOrEqual(width);
};

describe('a text in its box', () => {
  it('keeps the largest size when it fits', () => {
    expect(fitText('Léa Fontaine', box(), widthOf)).toEqual({ lines: ['Léa Fontaine'], size: 40 });
  });

  it('gets smaller, on one line, and no smaller than it must', () => {
    const text = 'Cercle de la Halle, Paris'; // 25 letters: 32 is the largest size that holds them.
    expect(fitText(text, box(), widthOf)).toEqual({ lines: [text], size: 32 });
  });

  it('breaks at a space in two lines at the smallest size, as even as they can be', () => {
    const fit = fitText('Fighters could fight all day because of you', box(), widthOf);
    expect(fit).toEqual({ lines: ['Fighters could fight', 'all day because of you'], size: 20 });
  });

  it('ends the second line with "…" when two lines are too short', () => {
    const { lines, size } = fitText('one two three four '.repeat(8), box(), widthOf);
    expect(size).toBe(20);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/[^ ]…$/);
    expectInside(lines, size, box());
    // Both lines are filled: the first one is not cut early.
    for (const line of lines) expect(widthOf(line, size)).toBeGreaterThan(330);
  });

  it('ends its one line with "…" when the box has one', () => {
    const { lines, size } = fitText('one two three four '.repeat(8), box({ lines: 1 }), widthOf);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/…$/);
    expectInside(lines, size, box());
  });

  it('cuts one word of 60 letters, and never widens the box', () => {
    const { lines, size } = fitText('M'.repeat(60), box(), widthOf);
    expect(lines).toEqual([`${'M'.repeat(39)}…`]);
    expectInside(lines, size, box());
  });

  it('cuts a long word that comes after a short one', () => {
    const { lines, size } = fitText(`Anna ${'M'.repeat(60)}`, box(), widthOf);
    expect(lines).toEqual(['Anna', `${'M'.repeat(39)}…`]);
    expectInside(lines, size, box());
  });

  it('never breaks at a no-break space', () => {
    const { lines } = fitText(
      `${'a'.repeat(30)} 5\u00a0h\u00a010 ${'b'.repeat(20)}`,
      box(),
      widthOf,
    );
    expect(lines.some((line) => line.includes('5\u00a0h\u00a010'))).toBe(true);
  });

  it.each([
    // The most even break of each is the bad one: before "2,", after "34", before the dot.
    ['Losers Round 2, on Sunday', ['Losers Round 2,', 'on Sunday']],
    ['won all 34 bouts here', ['won all 34 bouts', 'here']],
    ['Longswords · Sabre cut', ['Longswords ·', 'Sabre cut']],
  ])('keeps a number with its words, and starts no line with a dot: %s', (text, lines) => {
    expect(fitText(text, box({ width: 200 }), widthOf).lines).toEqual(lines);
  });

  it.each(['', '   '])('gives no line for the empty text "%s"', (text) => {
    expect(fitText(text, box(), widthOf).lines).toEqual([]);
  });
});

describe('a text that must stay whole', () => {
  it('takes the first smallest size that cuts nothing', () => {
    const name = 'Marie-Charlotte Dubois de la Tour Montfort'; // two lines of 22 letters at most
    const fit = fitWhole(name, box({ size: 60 }), [50, 36, 20], widthOf);
    expect(fit.size).toBe(36);
    expect(fit.lines.join(' ')).toBe(name);
  });

  it('is cut at the last size when none holds it', () => {
    const fit = fitWhole('M'.repeat(60), box({ size: 60 }), [50, 36, 20], widthOf);
    expect(fit).toEqual({ lines: [`${'M'.repeat(39)}…`], size: 20 });
  });
});
