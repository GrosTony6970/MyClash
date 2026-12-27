// @vitest-environment jsdom
import { createTranslator, messages } from '@myclash/i18n';
import type { PresentationStep, PresentedFighter } from '@myclash/types/presentation';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { DisplayMatch } from '../types/match-events';
import { PresentationStage } from './PresentationStage';
import type { ShownPresentation } from './read-memory';
import { drawnOf } from './sides';

/**
 * What the hall reads at each step (ruling 1824). The final of the Longsword Open: Anna Verdier (red)
 * against Chloé Marchand (blue), all invented. The words are the English ones.
 */
const t = createTranslator(messages.en);

const FINAL: DisplayMatch = {
  id: 'final',
  status: 'scheduled',
  matchNumberLabel: null,
  redScore: 0,
  blueScore: 0,
  redSideId: 'reg-anna',
  blueSideId: 'reg-chloe',
  winnerSideId: null,
  redFighterName: 'Anna Verdier',
  blueFighterName: 'Chloé Marchand',
  redFighterPhotoUrl: '/anna.png',
  blueFighterPhotoUrl: null,
  redClub: { name: 'Salle des Trois Lames', logoUrl: '/lames.png' },
  blueClub: { name: "Cercle de l'Estoc", logoUrl: null },
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
};

const ANNA: PresentedFighter = {
  kind: 'fighter',
  givenName: 'Anna',
  familyName: 'Verdier',
  photoUrl: '/anna.png',
  club: null,
  text: 'Left-handed.',
  boutsWon: { won: 7, fought: 8 },
  hemaRank: 112,
  medals: 5,
  winRate: 68,
};
const CHLOE: PresentedFighter = {
  ...ANNA,
  givenName: 'Chloé',
  familyName: 'Marchand',
  photoUrl: null,
  text: 'Third final in a row.',
  boutsWon: { won: 8, fought: 8 },
  hemaRank: 164,
  medals: 3,
  winRate: 61,
};
const ANSWER: ShownPresentation = {
  shown: true,
  red: ANNA,
  blue: CHLOE,
  met: { red: 2, blue: 1, times: 3 },
};

interface Look {
  step: PresentationStep;
  answer?: ShownPresentation | null;
  mirror?: boolean;
  match?: DisplayMatch;
  late?: boolean;
}

const stage = ({ step, answer = ANSWER, mirror = false, match = FINAL, late = false }: Look) => {
  const names = { red: match.redFighterName!, blue: match.blueFighterName! };
  return (
    <PresentationStage
      bout="final"
      step={step}
      motion="still"
      from={null}
      drawn={drawnOf(match, names, answer, late)}
      title="Longsword Open · Final"
      mirror={mirror}
      connectionCue={<span>chip</span>}
      t={t}
    />
  );
};

/** The page of a TV at this step. */
function draw(look: Look) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(stage(look));
  const photo = (color: 'red' | 'blue') =>
    host.querySelector(`[data-testid="presentation-photo-${color}"]`)!;
  /** The words as they follow each other, one line for each piece of text. */
  const words = [...host.querySelectorAll('p')].map((p) =>
    [...p.childNodes].map((node) => node.textContent).join(' / '),
  );
  return { html: host.innerHTML, words, photo, text: words.join(' | ') };
}
const isShown = (photo: Element) => !photo.classList.contains('invisible');

describe('the two steps of one Fighter', () => {
  it('step 1: red has the whole screen, and nothing of blue is there', () => {
    const { words, photo } = draw({ step: 1 });
    expect(words).toEqual([
      'Longsword Open · Final',
      'Anna / Verdier',
      ' / Salle des Trois Lames',
      'Left-handed.',
      '7 / 8',
      'Bouts won in this Tournament',
      '#112',
      'HEMA Ratings rank',
      '5',
      'Medals',
      '68%',
      'Win rate',
    ]);
    expect(isShown(photo('red'))).toBe(true);
    expect(isShown(photo('blue'))).toBe(false);
    expect(photo('blue').getAttribute('aria-hidden')).toBe('true');
  });

  it('step 2: blue has it', () => {
    const { text, photo } = draw({ step: 2 });
    expect(text).toContain('Chloé / Marchand');
    expect(text).toContain('Third final in a row.');
    expect(text).toContain('#164');
    expect(text).not.toMatch(/Anna|Verdier|Left-handed|#112/);
    expect(isShown(photo('blue'))).toBe(true);
    expect(isShown(photo('red'))).toBe(false);
  });

  it('gives a Fighter with no first name, no school, no text and no number no empty line', () => {
    const { words } = draw({
      step: 1,
      match: { ...FINAL, redFighterName: 'Verdier', redClub: null },
      answer: {
        ...ANSWER,
        red: {
          kind: 'fighter',
          givenName: '',
          familyName: 'Verdier',
          photoUrl: null,
          club: null,
          text: null,
        },
      },
    });
    expect(words).toEqual(['Longsword Open · Final', 'Verdier']);
  });

  it('shows what the Fighter typed as text, never as markup', () => {
    const typed = { ...ANSWER, red: { ...ANNA, text: '<b>x</b>' } };
    const { html, text } = draw({ step: 1, answer: typed });
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(text).toContain('<b>x</b>');
  });
});

it.each([1, 2, 3, 4] as const)('step %i has the title line and the connection chip', (step) => {
  const { html } = draw({ step });
  expect(html).toContain('Longsword Open · Final');
  expect(html).toContain('chip');
});

describe('step 3: both around the VS', () => {
  it('names both, with their numbers, and how often they met', () => {
    const { words, photo } = draw({ step: 3 });
    expect(words).toContain('VS');
    expect(words).toContain('Anna Verdier');
    expect(words).toContain('Chloé Marchand');
    expect(words).toContain('They have met 3 times / Anna 2 · Chloé 1');
    expect(words.filter((word) => word === 'Win rate')).toHaveLength(2);
    expect(isShown(photo('red')) && isShown(photo('blue'))).toBe(true);
    // The Fighter's own text is on the own step only (ruling 1835).
    expect(words.join()).not.toMatch(/Left-handed|Third final/);
  });

  it('says once for one meeting, and nothing for none', () => {
    const met = (times: ShownPresentation['met']) =>
      draw({ step: 3, answer: { ...ANSWER, met: times } }).text;
    expect(met({ red: 0, blue: 1, times: 1 })).toContain('They have met once / Anna 0 · Chloé 1');
    expect(met(null)).not.toContain('met');
  });

  it('names two Fighters of one first name in full', () => {
    const twins = { ...ANSWER, blue: { ...CHLOE, givenName: 'Anna' } };
    expect(draw({ step: 3, answer: twins }).text).toContain('Anna Verdier 2 · Anna Marchand 1');
  });
});

describe('step 4: the comparison', () => {
  it('sets the numbers face to face, and keeps the VS and the meetings', () => {
    const { words } = draw({ step: 4 });
    const at = words.indexOf('7 / 8');
    expect(words.slice(at, at + 12)).toEqual([
      '7 / 8',
      'Bouts won in this Tournament',
      '8 / 8',
      '#112',
      'HEMA Ratings rank',
      '#164',
      '5',
      'Medals',
      '3',
      '68%',
      'Win rate',
      '61%',
    ]);
    expect(words).toContain('VS');
    expect(words).toContain('They have met 3 times / Anna 2 · Chloé 1');
  });

  // Ruling 1833: with no line at all, the picture of step 3 stays.
  it('is the picture of step 3 when there is no line to draw', () => {
    const noLine = { ...ANSWER, blue: { ...CHLOE, ...NO_NUMBERS } };
    const four = draw({ step: 4, answer: noLine });
    expect(four.words).toEqual(draw({ step: 3, answer: noLine }).words);
    expect(four.photo('red').className).toBe(draw({ step: 3 }).photo('red').className);
  });
});
const NO_NUMBERS = {
  boutsWon: undefined,
  hemaRank: undefined,
  medals: undefined,
  winRate: undefined,
};

describe('before the answer is there', () => {
  it.each([
    [1, ['Longsword Open · Final', 'Anna / Verdier', ' / Salle des Trois Lames']],
    [2, ['Longsword Open · Final', 'Chloé / Marchand', "Cercle de l'Estoc"]],
  ] as const)('step %i has the name, the school and the photo of the scoreboard', (step, said) => {
    const { words, photo } = draw({ step, answer: null });
    expect(words).toEqual(said);
    expect(photo('red').querySelector('img')?.getAttribute('src')).toBe('/anna.png');
  });

  it.each([3, 4] as const)('step %i has both names, both schools and the VS', (step) => {
    const { words } = draw({ step, answer: null });
    expect(words).toEqual([
      'Longsword Open · Final',
      'VS',
      'Anna Verdier',
      ' / Salle des Trois Lames',
      'Chloé Marchand',
      "Cercle de l'Estoc",
    ]);
  });

  // The hall is reading "Maria / Luisa Conti" when the answer says "Maria Luisa / Conti".
  it('keeps the lines of a name that is already on the screen when the answer lands', () => {
    const match = { ...FINAL, redFighterName: 'Maria Luisa Conti' };
    const answer = {
      ...ANSWER,
      red: { ...ANNA, givenName: 'Maria Luisa', familyName: 'Conti' },
    };
    const name = (look: Partial<Look>) => draw({ step: 1, match, ...look }).words[1];
    expect(name({ answer: null })).toBe('Maria / Luisa Conti');
    expect(name({ answer, late: true })).toBe('Maria / Luisa Conti');
    expect(name({ answer })).toBe('Maria Luisa / Conti');
  });
});

describe('a screen with swapped sides', () => {
  const placeOf = (photo: Element) => (/ left-\[/.test(photo.className) ? 'left' : 'right');

  it('puts blue on the left in steps 3 and 4', () => {
    for (const step of [3, 4] as const) {
      const usual = draw({ step });
      const swapped = draw({ step, mirror: true });
      expect(usual.words.join().indexOf('Verdier')).toBeLessThan(
        usual.words.join().indexOf('Marchand'),
      );
      expect(swapped.words.join().indexOf('Marchand')).toBeLessThan(
        swapped.words.join().indexOf('Verdier'),
      );
      expect(placeOf(usual.photo('blue'))).toBe('right');
      expect(placeOf(swapped.photo('blue'))).toBe('left');
      expect(swapped.words).toContain('They have met 3 times / Chloé 1 · Anna 2');
    }
    const { words } = draw({ step: 4, mirror: true });
    expect(words.indexOf('#164')).toBeLessThan(words.indexOf('#112'));
  });

  // Ruling 1832: the scoreboard that follows has red on that side too.
  it('still presents red first, with its photo on the right', () => {
    const { text, photo } = draw({ step: 1, mirror: true });
    expect(text).toContain('Anna / Verdier');
    expect(isShown(photo('red'))).toBe(true);
    expect(placeOf(photo('red'))).toBe('right');
  });
});

describe('a photo', () => {
  it('is the initials when there is none', () => {
    const { photo } = draw({ step: 2 });
    expect(photo('blue').querySelector('img')).toBeNull();
    expect(photo('blue').textContent).toBe('CM');
  });

  it('becomes the initials when it does not load, and a new address has its own chance', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const show = (look: Look) => act(() => root.render(stage(look)));
    const red = () => host.querySelector('[data-testid="presentation-photo-red"]')!;

    show({ step: 1 });
    act(() => void red().querySelector('img')!.dispatchEvent(new Event('error')));
    expect(red().querySelector('img')).toBeNull();
    expect(red().textContent).toBe('AV');

    show({ step: 3 });
    expect(red().textContent).toBe('AV');
    show({ step: 3, match: { ...FINAL, redFighterPhotoUrl: '/anna-2.png' } });
    expect(red().querySelector('img')?.getAttribute('src')).toBe('/anna-2.png');
    act(() => root.unmount());
    host.remove();
  });
});

describe('the colours of the sides', () => {
  it('are those of the Tournament, legible on the stage, never a corner token', () => {
    const scoringConfig = {
      display: { sideColors: { red: 'black', blue: 'green' } },
    } as unknown as DisplayMatch['scoringConfig'];
    const { photo, html } = draw({ step: 3, match: { ...FINAL, scoringConfig } });
    // jsdom writes a colour as rgb(): slate for black (it would vanish on the stage), green as set.
    expect((photo('red') as HTMLElement).style.borderColor).toBe('rgb(226, 232, 240)');
    expect((photo('blue') as HTMLElement).style.borderColor).toBe('rgb(22, 163, 74)');
    expect(html).not.toContain('corner-');
  });
});
