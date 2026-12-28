import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GROUND_INKS, OTHER_LINE_ALPHA, type CardInks } from './draw-card';

/**
 * The ink of each card on its ground, measured from the token values, as `theme-ink-contrast.test.ts` of packages/ui
 * does for the pages. Every ground carries small text (its foot), so the one ink of a ground needs the 4.5 of WCAG AA
 * for all of it: that is more than the 3 that a text over 60 pixels needs.
 */
const CSS = readFileSync(join(__dirname, '../../../../../packages/ui/src/theme.css'), 'utf8');
const THEME = CSS.slice(CSS.indexOf('@theme {'), CSS.indexOf('\n}', CSS.indexOf('@theme {')));

const TOKENS: Record<keyof CardInks, string> = {
  accent: 'accent',
  accentForeground: 'accent-foreground',
  foreground: 'foreground',
  background: 'background',
  gold: 'gold',
};

type Rgb = [number, number, number];
function token(ink: keyof CardInks): Rgb {
  const hex = new RegExp(`--color-${TOKENS[ink]}:\\s*(#[0-9a-f]{6})`).exec(THEME)?.[1];
  if (!hex) throw new Error(`--color-${TOKENS[ink]} has no 6-digit hex value in theme.css`);
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
}

const over = (ink: Rgb, alpha: number, ground: Rgb) =>
  ink.map((value, at) => value * alpha + ground[at]! * (1 - alpha)) as Rgb;

function luminance(colour: Rgb): number {
  const [red, green, blue] = colour.map((value) => {
    const part = value / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
function contrast(one: Rgb, other: Rgb): number {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

describe('the inks of a card', () => {
  it.each(Object.entries(GROUND_INKS))('read on the %s ground', (_ground, { fill, ink }) => {
    expect(contrast(token(ink), token(fill))).toBeGreaterThanOrEqual(4.5);
  });

  it('are never white on gold, which nobody can read', () => {
    expect(contrast(token('accentForeground'), token('gold'))).toBeLessThan(3);
    expect(GROUND_INKS.gold.ink).toBe('foreground');
  });

  it.each(Object.entries(GROUND_INKS))(
    'show the other side’s line on the %s ground, by the 3 of a drawing',
    (_ground, { fill, ink }) => {
      const line = over(token(ink), OTHER_LINE_ALPHA, token(fill));
      expect(contrast(line, token(fill))).toBeGreaterThanOrEqual(3);
    },
  );
});
