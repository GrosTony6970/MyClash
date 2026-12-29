import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { TournamentPills, type TournamentPill } from './TournamentPills';

/** The row that picks which Tournament a page shows: one look, one meaning (ruling 1091). */
const TOURNAMENTS: TournamentPill[] = [
  { id: 'all', name: 'All participants', count: 12 },
  { id: 't1', name: 'Longsword', color: 'red' },
  { id: 't2', name: 'Sabre', color: null },
];

let root: Root;
let container: HTMLDivElement;

function Page() {
  const [chosen, setChosen] = useState('t1');
  return <TournamentPills tournaments={TOURNAMENTS} chosen={chosen} onChoose={setChosen} />;
}
const draw = (locale: 'en' | 'fr' = 'en') =>
  act(() =>
    root.render(
      <I18nProvider locale={locale}>
        <Page />
      </I18nProvider>,
    ),
  );
const pills = () => [...container.querySelectorAll('button')];
const pressed = () => pills().filter((pill) => pill.getAttribute('aria-pressed') === 'true');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('TournamentPills', () => {
  it("names its group in the reader's language", () => {
    const name = () => container.querySelector('[role="group"]')?.getAttribute('aria-label');
    draw('en');
    expect(name()).toBe('Tournaments');
    draw('fr');
    expect(name()).toBe('Tournois');
  });

  it('says which pill is pressed, one at a time, and moves it to the one picked', () => {
    draw();
    expect(pressed().map((pill) => pill.textContent)).toEqual(['Longsword']);
    act(() => pills()[2]!.click());
    expect(pressed().map((pill) => pill.textContent)).toEqual(['Sabre']);
  });

  it('draws a dot for a Tournament with a colour, and a count for a pill that has one', () => {
    draw();
    expect(pills().map((pill) => pill.textContent)).toEqual([
      'All participants12',
      'Longsword',
      'Sabre',
    ]);
    expect(pills().map((pill) => pill.querySelectorAll('[aria-hidden]').length)).toEqual([0, 1, 0]);
  });
});

/** Eight pages had four looks for one row. Each draws it with the one component, and no other. */
describe('the pages that pick a Tournament', () => {
  const PAGES = join(__dirname, '../../app/org/[slug]/events/[eventId]');
  it.each([
    'pools/page.tsx',
    'swiss/page.tsx',
    'persons/page.tsx',
    'bracket/page.tsx',
    'bracket/_tabs/RefereesTab.tsx',
    'finalranking/page.tsx',
    'teams/page.tsx',
    'armoury/page.tsx',
  ])('%s', (page) => {
    const source = readFileSync(join(PAGES, page), 'utf8');
    expect(source.match(/<TournamentPills\b/g)).toHaveLength(1);
    expect(source).not.toMatch(/<SegmentedTabs\b/);
  });
});
