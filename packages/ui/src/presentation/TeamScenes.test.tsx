// @vitest-environment jsdom
import { createTranslator, messages } from '@myclash/i18n';
import type { BoutTeam } from '@myclash/types/lineups';
import type { PresentationStep, PresentedTeam } from '@myclash/types/presentation';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { DisplayMatch } from '../types/match-events';
import { PresentationStage } from './PresentationStage';
import type { ShownPresentation } from './read-memory';
import { drawnOf } from './sides';

/**
 * What the hall reads of two teams at each step (rulings 1827, 1838, 1839): Lyon Blades (red, a black
 * team, with a logo) against Dijon Sabres (blue, with none), all invented. The words are the English ones.
 */
const t = createTranslator(messages.en);

const roster = (...names: (string | null)[]): BoutTeam => ({
  size: names.length,
  members: [
    ...names.flatMap((name, at) =>
      name === null ? [] : [{ teamSlotId: `s-${at}`, position: at + 1, name }],
    ),
    { teamSlotId: 's-reserve', position: null, name: 'Rosa Reserve' },
  ],
});

const FINAL: DisplayMatch = {
  id: 'final',
  status: 'scheduled',
  matchNumberLabel: null,
  redScore: 0,
  blueScore: 0,
  redSideId: 'team-lyon',
  blueSideId: 'team-dijon',
  winnerSideId: null,
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Dijon Sabres',
  redColour: 'black',
  blueColour: null,
  redLogoUrl: '/lyon.png',
  blueLogoUrl: null,
  redTeam: roster('Anna Verdier', 'Ben Morel', 'Cara Conti'),
  // Number 2 has no name.
  blueTeam: roster('Yann Roux', null, 'Zoé Lambert'),
  startedAt: null,
  endedAt: null,
};

const LYON: PresentedTeam = {
  kind: 'team',
  name: 'Lyon Blades',
  colour: 'black',
  logoUrl: '/lyon.png',
  boutsWon: { won: 5, fought: 6 },
  members: [
    { number: 1, givenName: 'Anna', familyName: 'Verdier', photoUrl: '/anna.png' },
    { number: 2, givenName: 'Ben', familyName: 'Morel', photoUrl: null },
    { number: 3, givenName: 'Cara', familyName: 'Conti', photoUrl: null },
  ],
};
const DIJON: PresentedTeam = {
  kind: 'team',
  name: 'Dijon Sabres',
  colour: null,
  logoUrl: null,
  boutsWon: { won: 4, fought: 6 },
  members: [
    { number: 1, givenName: 'Yann', familyName: 'Roux', photoUrl: null },
    { number: 3, givenName: 'Zoé', familyName: 'Lambert', photoUrl: null },
  ],
};
const ANSWER: ShownPresentation = {
  shown: true,
  red: LYON,
  blue: DIJON,
  met: { red: 1, blue: 1, times: 2 },
};

interface Look {
  step: PresentationStep;
  answer?: ShownPresentation | null;
  mirror?: boolean;
  match?: DisplayMatch;
  moves?: boolean;
}

const stage = ({ step, answer = ANSWER, mirror = false, match = FINAL, moves = false }: Look) => {
  const names = { red: match.redFighterName!, blue: match.blueFighterName! };
  return (
    <PresentationStage
      bout="final"
      step={step}
      motion={moves ? 'moves' : 'still'}
      from={null}
      drawn={drawnOf(match, names, answer, false)}
      title="Longsword Teams · Final"
      mirror={mirror}
      connectionCue={null}
      t={t}
    />
  );
};

function draw(look: Look) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(stage(look));
  const logo = (color: 'red' | 'blue') =>
    host.querySelector(`[data-testid="presentation-photo-${color}"]`)!;
  /** Each text, its lines and the two sides of its number joined with " / ". */
  const words = [...host.querySelectorAll('p')].map((p) =>
    [...p.childNodes]
      .map((node) => node.textContent!.trim())
      .filter(Boolean)
      .join(' / '),
  );
  return { host, words, logo, text: words.join(' | ') };
}

describe('the two steps of one team', () => {
  it('step 1: red has its logo, its name, its bouts won and its Fighters by number', () => {
    const { words, logo, host } = draw({ step: 1 });
    // No text, no rank, no medals and no rate (ruling 1838), and no Reserve (1839).
    expect(words).toEqual([
      'Longsword Teams · Final',
      'Lyon Blades',
      '5 / 6',
      'Bouts won in this Tournament',
      'Anna / Verdier',
      'Ben / Morel',
      'Cara / Conti',
    ]);
    const picture = logo('red').querySelector('img')!;
    expect(picture.getAttribute('src')).toBe('/lyon.png');
    // Whole, as on the scoreboard: a logo is not cropped as a face is.
    expect(picture.className).toContain('object-contain');
    // Anna's photo, and the initials of the two who have none.
    expect([...host.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
      '/lyon.png',
      '/anna.png',
    ]);
    expect(host.textContent).toContain('BM');
    expect(host.textContent).toContain('CC');
  });

  it('step 2: blue has it, with the initials of a team with no logo', () => {
    const { text, logo } = draw({ step: 2 });
    expect(text).toContain('Dijon Sabres');
    expect(text).toContain('Yann / Roux | Zoé / Lambert');
    expect(text).not.toMatch(/Lyon|Anna|5 \/ 6/);
    expect(logo('blue').textContent).toBe('DS');
  });

  it('puts the colour chip of a team before its name, for the dark stage, and none without', () => {
    const chip = (step: PresentationStep) =>
      [...draw({ step }).host.querySelectorAll('p [data-theme="dark"]')].map(
        (one) => one.parentElement!.textContent,
      );
    expect(chip(1)).toEqual([' Lyon Blades']);
    expect(chip(2)).toEqual([]);
    expect(chip(3)).toEqual([' Lyon Blades']);
    expect(chip(4)).toEqual([' Lyon Blades']);
  });

  it('a team of ten has two rows of five', () => {
    const ten = roster(...Array.from({ length: 10 }, (_, at) => `Ana No${at + 1}`));
    const rowsOf = (match: DisplayMatch) =>
      [...draw({ step: 1, match }).host.querySelectorAll('[data-testid="team-row"]')].map(
        (row) => row.querySelectorAll('p').length,
      );
    expect(rowsOf({ ...FINAL, redTeam: ten })).toEqual([5, 5]);
    expect(rowsOf(FINAL)).toEqual([3]);
  });

  it('a member’s photo that does not load becomes the initials', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    act(() => root.render(stage({ step: 1 })));
    act(() => void host.querySelector('img[src="/anna.png"]')!.dispatchEvent(new Event('error')));
    expect(host.querySelector('img[src="/anna.png"]')).toBeNull();
    expect(host.textContent).toContain('AV');
    act(() => root.unmount());
    host.remove();
  });
});

describe('step 3: both around the VS', () => {
  it('names both, with the bouts won and the meetings of this Tournament', () => {
    const { words } = draw({ step: 3 });
    expect(words).toEqual([
      'Longsword Teams · Final',
      'VS',
      'Lyon Blades',
      '5 / 6',
      'Bouts won in this Tournament',
      'Dijon Sabres',
      '4 / 6',
      'Bouts won in this Tournament',
      'They have met 2 times / Lyon Blades 1 · Dijon Sabres 1',
    ]);
  });
});

describe('step 4: number by number', () => {
  it('has the bouts won, then the Fighters face to face, and one name where a number is empty', () => {
    const { words } = draw({ step: 4 });
    expect(words).toEqual([
      'Longsword Teams · Final',
      'VS',
      'Lyon Blades',
      'Dijon Sabres',
      '5 / 6',
      'Bouts won in this Tournament',
      '4 / 6',
      'Anna Verdier',
      '1',
      'Yann Roux',
      'Ben Morel',
      '2',
      'Cara Conti',
      '3',
      'Zoé Lambert',
    ]);
  });

  it('keeps Zoé on her side of the line, with nobody facing Ben', () => {
    const second = draw({ step: 4 }).host.querySelectorAll('[data-testid="team-line"]')[1]!;
    expect([...second.children].map((cell) => cell.textContent)).toEqual(['Ben Morel', '2', '']);
  });

  it('gives a long name two lines among few Fighters, and one line among many', () => {
    const LONG = 'Jean-Baptiste Delacroix-Moreau';
    const names = (count: number) => {
      const redTeam = roster(LONG, ...Array.from({ length: count - 1 }, (_, at) => `Ana No${at}`));
      return draw({ step: 4, match: { ...FINAL, redTeam }, answer: null }).words;
    };
    // The scoreboard's name breaks after its first word.
    expect(names(5)).toContain('Jean-Baptiste / Delacroix-Moreau');
    expect(names(6)).toContain(LONG);
  });

  it('is there before the answer, without the bouts won', () => {
    const { words } = draw({ step: 4, answer: null });
    expect(words).toContain('Anna Verdier');
    expect(words).not.toContain('Bouts won in this Tournament');
  });

  it('is the picture of step 3 when nobody is named and nothing was fought', () => {
    const nobody = { ...FINAL, redTeam: roster(), blueTeam: roster() };
    const answer = {
      ...ANSWER,
      red: { ...LYON, boutsWon: undefined, members: [] },
      blue: { ...DIJON, boutsWon: undefined, members: [] },
    };
    expect(draw({ step: 4, match: nobody, answer }).words).toEqual(
      draw({ step: 3, match: nobody, answer }).words,
    );
  });
});

describe('a screen with swapped sides', () => {
  it('puts blue and its Fighters on the left, and presents red first with its logo on the right', () => {
    const { words, host } = draw({ step: 4, mirror: true });
    const first = host.querySelector('[data-testid="team-line"]')!;
    expect([...first.children].map((cell) => cell.textContent)).toEqual([
      'Yann Roux',
      '1',
      'Anna Verdier',
    ]);
    expect(words.indexOf('4 / 6')).toBeLessThan(words.indexOf('5 / 6'));
    const { text, logo } = draw({ step: 1, mirror: true });
    expect(text).toContain('Lyon Blades');
    expect(logo('red').className).toMatch(/ right-\[/);
  });
});

it('before the answer, each step has the names of the scoreboard, and nothing changes its place', () => {
  const { text, host } = draw({ step: 1, answer: null });
  expect(text).toContain('Lyon Blades | Anna / Verdier | Ben / Morel | Cara / Conti');
  expect(host.textContent).toContain('AV');
});

it('each Fighter comes in after the one before', () => {
  const delays = (step: PresentationStep) =>
    [...draw({ step, moves: true }).host.querySelectorAll<HTMLElement>('.motion-present-rise')].map(
      (line) => Number.parseInt(line.style.getPropertyValue('--present-delay')),
    );
  // The name, the bouts won, three Fighters.
  expect(delays(1)).toHaveLength(5);
  // The two names, the bouts won, three numbers.
  expect(delays(4)).toHaveLength(6);
  for (const step of [1, 4] as const) {
    expect(delays(step)).toEqual([...delays(step)].sort((a, b) => a - b));
    expect(new Set(delays(step)).size).toBeGreaterThan(4);
  }
});
