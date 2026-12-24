// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HeadToHeadCount, HeadToHeadLine } from '@myclash/types/head-to-head';
import { I18nProvider } from '../i18n/I18nProvider';
import { HeadToHeadBlock } from './HeadToHead';

/** What a reader sees of the bouts between two fighters (rulings 1740, 1741). */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const line = (matchId: string, over: Partial<HeadToHeadLine> = {}): HeadToHeadLine => ({
  matchId,
  eventSlug: 'fal',
  eventName: 'FAL',
  eventDate: '2025-03-14',
  tournamentName: 'Longsword Open',
  weapon: 'longsword',
  fought: true,
  club: false,
  scoreA: 7,
  scoreB: 5,
  result: 'a',
  ...over,
});
const FORFEIT = { fought: false, scoreA: null, scoreB: null };

function draw(
  count: Partial<HeadToHeadCount>,
  lines: HeadToHeadLine[],
  { on, locale = 'en' }: { on?: string; locale?: 'en' | 'fr' } = {},
) {
  const full = { meetings: 0, winsA: 0, winsB: 0, draws: 0, doubleLosses: 0, ...count };
  act(() =>
    root.render(
      <I18nProvider locale={locale}>
        <HeadToHeadBlock
          answer={{ shown: true, nameA: 'Martin', nameB: 'Dupont', count: full, lines }}
          returnTo="/e/fal/match/now"
          thisBoutId={on}
        />
      </I18nProvider>,
    ),
  );
  return {
    heading: container.querySelector('h2')?.textContent,
    count: container.querySelector('p')?.textContent,
    lines: [...container.querySelectorAll('[data-testid="head-to-head-line"]')],
  };
}

describe('the heading', () => {
  const club = line('c', { club: true });
  const forfeit = line('f', FORFEIT);
  it.each([
    ['two meetings', { meetings: 2, winsA: 2 }, [line('1'), line('2')], 'They have met 2 times'],
    ['one', { meetings: 1, winsA: 1 }, [line('1')], 'They have met once'],
    ['a forfeit only', {}, [forfeit], 'They have not fought each other yet'],
    [
      'club bouts only: they did fight',
      {},
      [club, forfeit],
      'They have only fought each other in club Events',
    ],
    [
      'a club forfeit only: they did not',
      {},
      [line('cf', { ...FORFEIT, club: true })],
      'They have not fought each other yet',
    ],
    ['no bout', {}, [], 'First meeting on MyClash'],
  ])('on a bout, %s', (_case, count, lines, words) => {
    const drawn = draw(count, lines, { on: 'now' });
    expect(drawn.heading).toBe(words);
    expect(drawn.count === undefined).toBe(!('meetings' in count));
  });

  it('in a history, where a bout in play is a line too, no bout is "none finished"', () => {
    expect(draw({}, []).heading).toBe('No finished bout between them yet');
  });

  it('counts one meeting in French', () => {
    const drawn = draw({ meetings: 1, winsA: 1 }, [line('1')], { locale: 'fr' });
    expect(drawn.heading).toBe('Déjà une rencontre');
  });
});

describe('the count', () => {
  it.each([
    [{ meetings: 2, winsA: 1, winsB: 1 }, 'Martin 1 · Dupont 1'],
    [
      { meetings: 4, winsA: 1, winsB: 1, draws: 1, doubleLosses: 1 },
      'Martin 1 · Dupont 1 · 1 draw · 1 double loss',
    ],
    [
      { meetings: 5, winsB: 1, draws: 2, doubleLosses: 2 },
      'Martin 0 · Dupont 1 · 2 draws · 2 double losses',
    ],
  ])('%o', (count, words) => {
    expect(draw(count, [line('1')]).count).toBe(words);
  });
});

describe('a line', () => {
  const text = (one: HeadToHeadLine, on?: string) =>
    draw({}, [one], { on }).lines[0]?.textContent ?? '';

  it('says where, when, the score and who won, and opens its bout with this page as its way back', () => {
    const [drawn] = draw({}, [line('m-1', { result: 'b', scoreA: 4, scoreB: 6 })]).lines;
    expect(drawn?.textContent).toBe('FAL · Longsword Openlongsword · 14 Mar 20254–6Dupont');
    expect(drawn?.querySelector('a')?.getAttribute('href')).toBe(
      '/e/fal/match/m-1?return=%2Fe%2Ffal%2Fmatch%2Fnow',
    );
  });

  it.each([
    ['a draw', { result: 'draw' as const }, '7–5Draw'],
    ['a double loss', { result: 'double_loss' as const, scoreA: 0, scoreB: 0 }, '0–0Double loss'],
    ['a club bout keeps its score', { club: true }, 'Club event7–5Martin'],
    ['a forfeit has no score and no winner', FORFEIT, 'forfeit'],
    ['a club forfeit has both marks', { ...FORFEIT, club: true }, 'forfeitClub event'],
  ])('%s', (_case, over, end) => {
    expect(text(line('1', over)).split('14 Mar 2025')[1]).toBe(end);
  });

  it('shows a Tournament with no weapon without a stray separator', () => {
    expect(text(line('1', { weapon: null }))).toContain('Longsword Open14 Mar 2025');
  });

  it('marks the bout whose page this is, and does not link it', () => {
    const { lines } = draw({}, [line('now'), line('before')], { on: 'now' });
    expect(lines.map((one) => one.textContent?.includes('this bout'))).toEqual([true, false]);
    expect(lines.map((one) => one.querySelector('a') !== null)).toEqual([false, true]);
  });
});
