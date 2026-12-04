// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { useI18n } from '@myclash/next-i18n/client';
import type { Translator } from '@myclash/ui';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import { WhoScoredTable, type WhoScoredRow } from './WhoScoredTable';

/**
 * "Who scored" is drawn by the team page on the server and by the bout page's client part (A8):
 * one component, handed the translator, so both draw the same markup (review pass 1, MINOR 2).
 */
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROWS: WhoScoredRow[] = [
  {
    name: 'Anna Martin',
    position: 1,
    removed: false,
    fighterSlug: 'anna-martin',
    scored: 6,
    taken: 2,
  },
  { name: 'Ben Martin', position: 2, removed: false, fighterSlug: null, scored: 5, taken: 4 },
  { name: null, position: 3, removed: false, fighterSlug: null, scored: 2, taken: 1 },
  { name: null, position: 4, removed: true, fighterSlug: null, scored: 1, taken: 0 },
  { name: null, position: null, removed: false, fighterSlug: null, scored: 1, taken: 0 },
];

const table = (t: Translator) => (
  <WhoScoredTable
    caption="Who scored"
    rows={ROWS}
    fromCards={1}
    top={{ scored: 6, names: ['Anna Martin'] }}
    t={t}
  />
);

const serverMarkup = () => renderToStaticMarkup(table(createTranslator(getMessages('en'))));

function ClientTable() {
  return table(useI18n().t);
}

function clientMarkup(): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <ClientTable />
      </I18nProvider>,
    ),
  );
  const html = host.innerHTML;
  act(() => root.unmount());
  return html;
}

describe('WhoScoredTable', () => {
  it('names each row: the person, "Fighter 3", "Seat 4 (removed)", "No Fighter recorded"', () => {
    const host = document.createElement('div');
    host.innerHTML = serverMarkup();

    const rows = [...host.querySelectorAll('tbody tr')].map((row) =>
      [...row.children].map((cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ['Anna Martin', '6', '2'],
      ['Ben Martin', '5', '4'],
      ['Fighter 3', '2', '1'],
      ['Seat 4 (removed)', '1', '0'],
      ['No Fighter recorded', '1', '0'],
    ]);
    // A link only where the person's fighter page answers.
    expect([...host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/fighters/anna-martin',
    ]);
    expect(host.textContent).toContain('From cards: 1');
    expect(host.textContent).toContain('Top scorer: Anna Martin');
  });

  it('three tied at the top read as their count', () => {
    const html = renderToStaticMarkup(
      <WhoScoredTable
        caption="Who scored"
        rows={ROWS}
        fromCards={0}
        top={{ scored: 6, tied: 3 }}
        t={createTranslator(getMessages('en'))}
      />,
    );

    expect(html).toContain('3 tied for top scorer');
    // No card gave a point: no line for it.
    expect(html).not.toContain('From cards');
  });

  it('draws the same markup on the server and in a client part', () => {
    expect(clientMarkup()).toBe(serverMarkup());
  });
});

// The bout page's rounds (A8; plan calls 15, 16): a round the doubles limit wiped keeps its hits in
// the rows, and one muted line says its board was wiped.
describe('WhoScoredTable, a round wiped by the doubles limit', () => {
  const t = createTranslator(getMessages('en'));
  const board = (round: number, zeroed: boolean) => ({ round, red: 0, blue: 0, zeroed });
  const draw = (boards: ReturnType<typeof board>[]) => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(
      <WhoScoredTable
        caption="Lyon Blades"
        rows={ROWS.slice(0, 1).map((row) => ({
          ...row,
          byRound: boards.map(({ round }) => ({ round, scored: 2, taken: 1 })),
        }))}
        fromCards={0}
        top={null}
        rounds={{ boards, cards: [], won: { own: 1, other: 1 } }}
        t={t}
      />,
    );
    return host;
  };

  it('says so for that round, and still lists its hits', () => {
    const host = draw([board(1, false), board(2, true)]);

    expect(host.textContent).toContain(
      'R2: the score was wiped by the doubles limit; its hits stay listed.',
    );
    expect(host.textContent).not.toContain('R1: the score');
    expect([...host.querySelectorAll('tbody td')].map((cell) => cell.textContent)).toEqual([
      '2',
      '2',
      '6',
      '2',
    ]);
  });

  it('on a bout of one round, says so without a round number', () => {
    const host = draw([board(1, true)]);

    expect(host.textContent).toContain(
      'The score was wiped by the doubles limit; the hits stay listed.',
    );
    expect(host.querySelector('tbody tr')?.textContent).toContain('Anna Martin');
  });

  it('draws no such line for a round that was not wiped', () => {
    expect(draw([board(1, false), board(2, false)]).textContent).not.toContain('doubles limit');
    expect(draw([board(1, false)]).textContent).not.toContain('doubles limit');
  });
});
