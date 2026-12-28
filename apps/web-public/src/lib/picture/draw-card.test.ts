import { describe, expect, it } from 'vitest';
import type { RecapCard } from '@myclash/types/recap';
import type { CardFace } from './card-face';
import type { PlacedText } from './card-pen';
import { drawCard, type CardInks } from './draw-card';
import { bestWin, EVERY_CARD, faceOf, facesIn, place, recapOf } from '../recap/recap.fixtures';

const INKS: CardInks = {
  accent: 'the accent',
  accentForeground: 'the ink on the accent',
  foreground: 'the foreground',
  background: 'the background',
  gold: 'the gold',
};
const FACES = { display: 'Display, system-ui', body: 'Body, system-ui' };
const [WIDTH, HEIGHT, EDGE] = [1080, 1350, 64];
/** Where every text ends at the latest. On the left the number alone hangs out, to `EDGE`. */
const RIGHT = WIDTH - 86;

type Call = { does: string; fill: string; font: string; args: unknown[] };

/** A context that notes each call with the ink and the type of that moment. A letter is `em` as wide as its type. */
function recorder(em = 0.55) {
  const calls: Call[] = [];
  const state = { fillStyle: '', font: '', letterSpacing: '0px' };
  // A text is set in a third of its size, and enlarged.
  const sizeNow = () => Number(/([\d.]+)px/.exec(state.font)?.[1]);
  const widthOf = (text: string) =>
    [...text].length * (em * sizeNow() + Number.parseFloat(state.letterSpacing));
  const ctx = new Proxy(state, {
    get: (target, name: string) => {
      if (name === 'measureText') return (text: string) => ({ width: widthOf(text) });
      if (name in target) return target[name as keyof typeof state];
      return (...args: unknown[]) =>
        calls.push({ does: name, fill: state.fillStyle, font: state.font, args });
    },
  }) as unknown as CanvasRenderingContext2D;
  const named = (does: string) => calls.filter((call) => call.does === does);
  return { ctx, calls, named };
}

const LONG_NAME = 'Maximilienne-Alexandrine Papadopoulou-Montgomery de la Tour V'.slice(0, 60);
const LONG_EVENT =
  'The twenty-fifth international open of historical fencing of the two banks of the great river'.slice(
    0,
    90,
  );
const LONG_CLUB = 'Association sportive et culturelle des Lames du Haut-Rhône Est'.slice(0, 60);
const FOUR = [1, 2, 3, 4];

/** Each kind with its longest words, and four lines where it can have some. */
const LONG_CARDS: RecapCard[] = [
  EVERY_CARD.crew,
  EVERY_CARD.winsInARow,
  EVERY_CARD.points,
  EVERY_CARD.timeAtPiste,
  EVERY_CARD.thankYou,
  EVERY_CARD.practice,
  {
    kind: 'places',
    best: place({ tournament: LONG_EVENT, team: LONG_CLUB, place: 101, of: 1000 }),
    others: FOUR.map(() => place({ tournament: LONG_EVENT, place: 101, of: 1000 })),
  },
  { kind: 'places', best: place({ team: LONG_CLUB, place: 3 }), others: FOUR.map(() => place()) },
  { kind: 'places', best: place({ place: null, of: null }), others: FOUR.map(() => place()) },
  bestWin({ hers: 20, other: 18, line: null, team: LONG_CLUB }),
  bestWin({ team: LONG_CLUB }),
  { kind: 'taught', titles: FOUR.map(() => LONG_EVENT), people: 128 },
  {
    kind: 'workshops',
    workshops: FOUR.map(() => ({ title: LONG_EVENT, instructors: [LONG_NAME, LONG_NAME] })),
  },
  { kind: 'teammates', team: LONG_CLUB, names: [...FOUR, ...FOUR].map(() => LONG_NAME) },
  {
    kind: 'peopleMet',
    opponents: 17,
    firstTime: 12,
    clubs: FOUR.map(() => ({ name: LONG_CLUB, met: 12 })),
  },
  {
    kind: 'medalBouts',
    bouts: FOUR.map((at) => ({
      medal: at % 2 ? 'final' : 'third',
      weapon: LONG_EVENT,
      at: '2026-12-13T15:40:00Z',
    })),
  },
];
const LONG = recapOf(LONG_CARDS, {
  event: { name: LONG_EVENT },
  person: { givenName: '', familyName: LONG_NAME, club: LONG_CLUB },
  did: {
    bouts: 17,
    weapons: ['Longsword', 'Sabre', 'Rapier'],
    crewBouts: 34,
    followed: 2,
    taught: 3,
  },
});
const SHORT = recapOf(Object.values(EVERY_CARD));

const cases = (['en', 'fr'] as const).flatMap((locale) =>
  [
    ['long', LONG],
    ['short', SHORT],
  ].flatMap(([length, answer]) =>
    facesIn(answer as typeof LONG, locale).map(
      (face, at) =>
        [`${locale}, ${length}, card ${at}: ${face.kicker.slice(0, 30)}`, face] as const,
    ),
  ),
);

const overlap = (one: PlacedText, other: PlacedText) =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

describe('a card drawn on a canvas', () => {
  // The two faces of the site are 0.5 to 0.6 of their type wide: 0.62 is wider than any real text.
  it.each(cases)('keeps every text inside its frame, and apart: %s', (_name, face) => {
    const { ctx } = recorder(0.62);
    const placed = drawCard(ctx, face, INKS, FACES, 'LF');
    expect(placed.length).toBeGreaterThanOrEqual(4);
    for (const { text, x, y, width, height } of placed) {
      expect(text).not.toBe('');
      expect(x, text).toBeGreaterThanOrEqual(EDGE);
      expect(y, text).toBeGreaterThanOrEqual(EDGE);
      expect(x + width, text).toBeLessThanOrEqual(RIGHT);
      expect(y + height, text).toBeLessThanOrEqual(HEIGHT - EDGE);
    }
    const touching = placed.flatMap((one, at) =>
      placed.slice(at + 1).flatMap((other) => (overlap(one, other) ? [[one, other]] : [])),
    );
    expect(touching).toEqual([]);
  });

  it.each(cases)('draws each word it says that it placed: %s', (_name, face) => {
    const { ctx, named } = recorder();
    const placed = drawCard(ctx, face, INKS, FACES, 'LF');
    expect(named('fillText').map(({ args }) => args[0])).toEqual(placed.map(({ text }) => text));
  });

  it('leaves no word out when they are short', () => {
    for (const face of facesIn(SHORT)) {
      const { ctx } = recorder(0.5);
      const drawn = drawCard(ctx, face, INKS, FACES, 'LF')
        .map(({ text }) => text)
        .join(' ');
      const words = [
        ...face.kicker.split('\n'),
        ...face.big.split(/\s/),
        face.suffix,
        face.sentence,
        face.detail,
        ...face.rows.flatMap(({ left, right }) => [left, right]),
        ...face.foot.left,
        face.foot.right,
      ];
      for (const word of words) expect(drawn).toContain(word);
      expect(drawn).not.toContain('…');
    }
  });

  it.each([
    ['red', 'the accent', 'the ink on the accent'],
    ['paper', 'the background', 'the accent'],
    ['ink', 'the foreground', 'the background'],
    ['gold', 'the gold', 'the foreground'],
  ] as const)('paints the %s ground first, then writes in its ink', (ground, fill, ink) => {
    const { ctx, calls, named } = recorder();
    drawCard(ctx, { ...faceOf(EVERY_CARD.crew), ground }, INKS, FACES, '');
    const painted = calls.filter(({ does }) => /^(fill|stroke|drawImage)/.test(does));
    expect(painted[0]).toMatchObject({ does: 'fillRect', fill, args: [0, 0, WIDTH, HEIGHT] });
    expect(new Set(named('fillText').map((call) => call.fill))).toEqual(new Set([ink]));
  });

  it('writes the number, the name and the sentence in the display face, the rest in the body face', () => {
    const { ctx, named } = recorder();
    drawCard(ctx, faceOf(EVERY_CARD.points), INKS, FACES, '');
    const faceOfText = new Map(
      named('fillText').map(({ args, font }) => [
        args[0],
        font.includes('Display') ? 'display' : 'body',
      ]),
    );
    expect(Object.fromEntries(faceOfText)).toMatchObject({
      '29': 'display',
      'in 7 bouts': 'display',
      MyClash: 'display',
      'Points scored': 'body',
      'Léa Fontaine': 'body',
    });
  });
});

describe('the large number', () => {
  /** Each part of it: its size, where its baseline is, and where its ink starts and ends. */
  const numberOf = (face: CardFace, em = 0.62) => {
    const { ctx, named } = recorder(em);
    const placed = drawCard(ctx, face, INKS, FACES, '');
    const texts = face.big.split(/\s/);
    const first = placed.findIndex(({ text }) => text === texts[0]);
    return texts.map((text, at) => {
      const { font, args } = named('fillText')[first + at]!;
      const size = 3 * Number(/([\d.]+)px/.exec(font)?.[1]);
      const { x, width, text: drawn } = placed[first + at]!;
      expect(drawn).toBe(text);
      const isUnit = /[a-z]/.test(text);
      // The digits stand closer than their type says, the last one too: its ink passes its width by as much.
      return { isUnit, size, baseline: args[2], x, end: x + width + (isUnit ? 0 : 0.05 * size) };
    });
  };
  const lasting = (minutes: number, locale: 'en' | 'fr') =>
    faceOf({ kind: 'timeAtPiste', ms: minutes * 60_000 }, locale);
  const LENGTHS = (['en', 'fr'] as const).flatMap((locale) =>
    [35, 42, 120, 210, 310, 600, 725].map(
      (minutes) => [lasting(minutes, locale).big, lasting(minutes, locale)] as const,
    ),
  );

  it.each(LENGTHS)(
    '%s: the units are half as large, on the same line, a space apart',
    (_, face) => {
      const parts = numberOf(face);
      const digits = parts.find(({ isUnit }) => !isUnit)!;
      expect(parts.some(({ isUnit }) => isUnit)).toBe(true);
      for (const { isUnit, size, baseline } of parts) {
        expect(size).toBeCloseTo(isUnit ? digits.size / 2 : digits.size);
        expect(baseline).toBeCloseTo(digits.baseline as number);
      }
      parts.slice(1).forEach(({ x }, at) => {
        expect(x - parts[at]!.end).toBeGreaterThan(0.1 * digits.size);
      });
    },
  );

  it.each([
    ...LENGTHS,
    ['20–18', faceOf(bestWin({ hers: 20, other: 18, line: null }))] as const,
    ['144', faceOf({ kind: 'points', points: 144, bouts: 9, fastestMs: null })] as const,
  ])('%s fills the card, and its ink ends inside the margin', (_, face) => {
    for (const em of [0.5, 0.62]) {
      const parts = numberOf(face, em);
      const { end } = parts.at(-1)!;
      expect(end).toBeLessThanOrEqual(RIGHT + 0.01);
      // Else it is as large as a number can be.
      if (parts[0]!.size < 700) expect(end).toBeGreaterThan(RIGHT - 20);
    }
  });
});

describe('a line that breaks between two things she did', () => {
  it('leaves the dot between them away; the other dots stay', () => {
    const did = { bouts: 9, weapons: ['Longsword', 'Sabre'], crewBouts: 6, followed: 1 };
    const [cover] = facesIn(recapOf([{ ...EVERY_CARD.crew, piste: 6, table: 0 }], { did }), 'fr');
    const { ctx } = recorder(0.5);
    const texts = drawCard(ctx, cover!, INKS, FACES, 'LF').map(({ text }) => text);
    expect(texts).toContain('9 combats, Longsword, Sabre');
    expect(texts).toContain('6 combats arbitrés · Un atelier suivi');
    // A screen reader still hears them all.
    expect(cover!.alt).toContain('Sabre · 6 combats arbitrés · Un atelier suivi');
  });
});

describe('the cover’s portrait', () => {
  const [cover] = facesIn(recapOf([])) as [CardFace];

  it('is the photo, cut to a circle, with no initials', () => {
    const { ctx, calls, named } = recorder();
    // Wider than high: the middle square of it.
    const photo = { naturalWidth: 900, naturalHeight: 600 } as HTMLImageElement;
    const placed = drawCard(ctx, cover, INKS, FACES, photo);
    const [image] = named('drawImage');
    expect(image?.args.slice(0, 5)).toEqual([photo, 150, 0, 600, 600]);
    const order = calls.map(({ does }) => does);
    expect(order.indexOf('clip')).toBeGreaterThan(order.indexOf('arc'));
    expect(order.indexOf('drawImage')).toBeGreaterThan(order.indexOf('clip'));
    // The words after it are not cut to its circle.
    expect(order[order.indexOf('drawImage') + 1]).toBe('restore');
    expect(placed.map(({ text }) => text)).not.toContain('LF');
  });

  it('is the initials when there is no photo', () => {
    const { ctx, named } = recorder();
    const placed = drawCard(ctx, cover, INKS, FACES, 'LF');
    expect(placed.map(({ text }) => text)).toContain('LF');
    expect(named('drawImage')).toEqual([]);
  });

  it('is on the cover alone', () => {
    const { ctx, named } = recorder();
    const placed = drawCard(ctx, faceOf(EVERY_CARD.points), INKS, FACES, 'LF');
    expect(placed.map(({ text }) => text)).not.toContain('LF');
    expect(named('arc')).toEqual([]);
  });
});

describe('the line of the score', () => {
  it('is drawn twice, the other side first, inside the frame, and ends in a dot', () => {
    const { ctx, calls, named } = recorder();
    drawCard(ctx, faceOf(bestWin()), INKS, FACES, '');
    expect(named('stroke')).toHaveLength(2);
    const points = calls.filter(({ does }) => does === 'lineTo' || does === 'moveTo');
    for (const { args } of points) {
      const [x, y] = args as [number, number];
      expect(x).toBeGreaterThanOrEqual(EDGE);
      expect(x).toBeLessThanOrEqual(WIDTH - EDGE);
      expect(y).toBeGreaterThan(HEIGHT / 2);
      expect(y).toBeLessThan(HEIGHT - EDGE);
    }
    // The dot stands on the last point of her line, the higher one: 7 against 2.
    const last = points.at(-1)!.args as [number, number];
    expect(named('arc')[0]!.args.slice(0, 2)).toEqual(last);
    const otherLast = points.slice(0, points.length / 2).at(-1)!.args as [number, number];
    expect(last[1]).toBeLessThan(otherLast[1]);
  });

  it('is not drawn for a card without one', () => {
    const { ctx, named } = recorder();
    drawCard(ctx, faceOf(bestWin({ line: null })), INKS, FACES, '');
    expect(named('stroke')).toEqual([]);
  });
});
