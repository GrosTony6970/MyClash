import { describe, expect, it } from 'vitest';
import { BOUTS, face } from '../replay/bout-face.fixtures';
import { bout, LEA } from '../replay/bouts.fixtures';
import type { CardFace } from './card-face';
import { EDGE, FACES, HEIGHT, INKS, recorder, RIGHT, touching } from './canvas.fixtures';
import { drawCard } from './draw-card';

/** The picture of a bout on the canvas: what a card of a recap never asks of it. */

const LONG = {
  names: {
    red: 'Maximilienne-Alexandrine Papadopoulou-Montgomery de la Tours',
    blue: 'Jean-Christophe Vandenbroucke-Desrochers du Moulin de Lahaye',
  },
  place: {
    weapon: 'Longsword and buckler',
    eventName: 'The twenty-fifth international open of historical fencing of the two',
  },
};
const draw = (one: CardFace, em = 0.5) => {
  const canvas = recorder(em);
  return { ...canvas, placed: drawCard(canvas.ctx, one, INKS, FACES) };
};
const cases = (['en', 'fr'] as const).flatMap((locale) =>
  Object.entries(BOUTS).flatMap(([name, fought]) => [
    [`${locale}, ${name}`, face(fought, { locale })] as const,
    [`${locale}, ${name}, long names`, face(fought, { locale, ...LONG })] as const,
  ]),
);
const sizeOf = (font: string) => 3 * Number(/([\d.]+)px/.exec(font)?.[1]);

describe('the picture of a bout', () => {
  it.each(cases)('keeps every text inside its frame, and apart: %s', (_, one) => {
    for (const em of [0.5, 0.62]) {
      const { placed } = draw(one, em);
      expect(placed.length).toBeGreaterThanOrEqual(5);
      for (const { text, x, y, width, height } of placed) {
        expect(x, text).toBeGreaterThanOrEqual(EDGE);
        expect(y, text).toBeGreaterThanOrEqual(EDGE);
        expect(x + width, text).toBeLessThanOrEqual(RIGHT);
        expect(y + height, text).toBeLessThanOrEqual(HEIGHT - EDGE);
      }
      expect(touching(placed)).toEqual([]);
    }
  });

  it.each(cases)('holds both names, the sentence and the score whole: %s', (_, one) => {
    const drawn = draw(one)
      .placed.map(({ text }) => text)
      .join(' ');
    const words = [one.kicker, one.sentence, one.score, one.detail, one.big];
    for (const word of words.flatMap((some) => some.split('\n'))) {
      // A long name breaks at a space, and holds every letter.
      expect(drawn.replaceAll('\u00a0', ' ')).toContain(word.replaceAll('\u00a0', ' '));
    }
    expect(drawn).not.toContain('…');
  });

  it('names the winner whole, 60 letters too, on the lower score', () => {
    const { red } = LONG.names;
    const fought = bout('b2 r1', [1, 2], { winnerSideId: LEA });
    for (const em of [0.5, 0.6]) {
      const { placed } = draw(face(fought, LONG), em);
      const at = placed.findIndex(({ text }) => text.startsWith('Winner:'));
      expect(`${placed[at]!.text} ${placed[at + 1]!.text}`).toBe(`Winner: ${red}`);
    }
  });
});

describe('the sentence of a story', () => {
  it('stands on its own lines, in one size, the largest of the picture', () => {
    for (const fought of [BOUTS.comeback, BOUTS.lastHit, BOUTS.leadChanges, BOUTS.rounds]) {
      const one = face(fought);
      const { named } = draw(one, 0.48);
      const sizes = new Map(
        named('fillText').map(({ args, font }) => [args[0] as string, sizeOf(font)]),
      );
      const lines = one.sentence.split('\n');
      const [size] = lines.map((line) => sizes.get(line));
      expect(lines.map((line) => sizes.get(line))).toEqual(lines.map(() => size));
      expect(size).toBeGreaterThan(120);
      for (const [text, other] of sizes)
        if (!lines.includes(text)) expect(other).toBeLessThan(size!);
    }
  });

  it('has lines so far apart that a "g" does not touch the "d" under it', () => {
    const one = face(BOUTS.leadChanges, { locale: 'fr' });
    const { placed, named } = draw(one);
    const at = placed.findIndex(({ text }) => text === '4 changements');
    const size = sizeOf(named('fillText')[at]!.font);
    expect(placed[at + 1]!.text).toBe('de leader');
    // The display face goes 0.26 of its size under its line, and 0.76 over it.
    expect(placed[at + 1]!.y - placed[at]!.y).toBeGreaterThan(1.05 * size);
  });

  it('fills its width, as far as the room over it lets it', () => {
    const { placed } = draw(face(BOUTS.lastHit), 0.55);
    const longest = placed.find(({ text }) => text === 'the last hit')!;
    expect(longest.x + longest.width).toBeGreaterThan(RIGHT - 30);
    // Three short lines, two names of two lines each and a long Event: its height is the limit.
    const short = { ...face(BOUTS.leadChanges, LONG), sentence: 'One\ntwo\nsix' };
    const { placed: tight } = draw(short, 0.62);
    expect(touching(tight)).toEqual([]);
    expect(Math.max(...tight.map(({ x, width }) => x + width))).toBeLessThanOrEqual(RIGHT);
  });
});

describe('the line of a bout', () => {
  const strokes = (one: CardFace) => draw(one).named('stroke');
  const points = (one: CardFace) =>
    draw(one)
      .calls.filter(({ does }) => /^(lineTo|moveTo|arc)$/u.test(does))
      .map(({ args }) => args as number[]);

  it('has the winner’s thicker, and in a draw both of one width', () => {
    const [other, own] = strokes(face(BOUTS.comeback)).map(({ lineWidth }) => lineWidth);
    expect(own).toBeGreaterThan(other! + 4);
    const [blue, red] = strokes(face(BOUTS.draw)).map(({ lineWidth }) => lineWidth);
    expect(blue).toBe(red);
    expect(blue).toBeGreaterThan(8);
  });

  it('that never moves is flat, over the foot, and leaves its room to the score', () => {
    const all = points(face(BOUTS.doubles));
    expect(all.length).toBeGreaterThan(8);
    expect(all.flat().every(Number.isFinite)).toBe(true);
    const heights = new Set(all.map(([, y]) => y));
    expect(heights.size).toBe(1);
    const top = (one: CardFace, text: string) =>
      draw(one).placed.find((some) => some.text === text)!.y;
    const moving = { ...face(BOUTS.doubles), line: { hers: [0, 1], other: [0, 0] } };
    expect(top(face(BOUTS.doubles), 'Draw')).toBeGreaterThan(top(moving, 'Draw') + 200);
  });

  it('that moves by one side alone keeps the other at its foot', () => {
    const all = points(face(BOUTS.sevenNil));
    expect(all.flat().every(Number.isFinite)).toBe(true);
    expect(new Set(all.map(([, y]) => y)).size).toBeGreaterThan(3);
  });
});

describe('the rounds', () => {
  it('of eleven duels stand on six lines, all in one size, under a score that is still the largest', () => {
    const one = face(BOUTS.elevenDuels);
    const { placed, named } = draw(one);
    const texts = one.rows.flatMap(({ left, right }) => [left, right]).filter(Boolean);
    expect(texts).toHaveLength(11);
    const rows = placed.filter(({ text }) => texts.includes(text));
    expect(new Set(rows.map(({ y }) => y)).size).toBe(6);
    expect(new Set(rows.map(({ height }) => height)).size).toBe(1);
    const sizes = named('fillText').map(({ args, font }) => [args[0], sizeOf(font)] as const);
    expect(sizes.find(([text]) => text === '6–5')![1]).toBeGreaterThan(300);
  });
});
