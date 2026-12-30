// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { useI18n } from '@myclash/next-i18n/client';
import type { Translator } from '@myclash/ui';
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
    fromCorrections={0}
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
        fromCorrections={0}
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
        fromCorrections={0}
        top={null}
        rounds={{ boards, cards: [], corrections: [], won: { own: 1, other: 1 } }}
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

  it('a round`s header reads "R1" on screen and "Round 1" to a screen reader (closing review 2, M5)', () => {
    const head = draw([board(1, false), board(2, false)]).querySelector('thead')!;

    const shown = [...head.querySelectorAll('[aria-hidden="true"]')];
    expect(shown.map((span) => span.textContent)).toEqual(['R1', 'R2']);
    const read = [...head.querySelectorAll('.sr-only')];
    expect(read.map((span) => span.textContent)).toEqual(['Round 1', 'Round 2']);
  });

  it('draws no such line for a round that was not wiped', () => {
    expect(draw([board(1, false), board(2, false)]).textContent).not.toContain('doubles limit');
    expect(draw([board(1, false)]).textContent).not.toContain('doubles limit');
  });
});

// Closing review 2, M2: card points are the penalty ruleset's, any sign. A yellow worth +1 in R1
// and a red worth -1 in R2 add up to 0, yet each round's column needs its cards to make its board.
describe('WhoScoredTable, the points no Fighter scored', () => {
  it('draws the cards row though it adds up to 0, then the score corrections, round by round', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(
      <WhoScoredTable
        caption="Lyon Blades"
        rows={[
          {
            ...ROWS[0]!,
            byRound: [
              { round: 1, scored: 3, taken: 1 },
              { round: 2, scored: 3, taken: 1 },
            ],
          },
        ]}
        fromCards={0}
        fromCorrections={0}
        top={null}
        rounds={{
          boards: [
            { round: 1, red: 4, blue: 2, zeroed: false },
            { round: 2, red: 2, blue: 3, zeroed: false },
          ],
          cards: [
            { round: 1, points: 1 },
            { round: 2, points: -1 },
          ],
          corrections: [{ round: 2, points: 2 }],
          won: { own: 1, other: 1 },
        }}
        t={createTranslator(getMessages('en'))}
      />,
    );

    expect(
      [...host.querySelectorAll('tfoot tr')].map((tr) =>
        [...tr.children].map((cell) => cell.textContent),
      ),
    ).toEqual([
      ['From cards', '1', '-1', '0', ''],
      ['From corrections', '0', '2', '2', ''],
    ]);
  });

  it('says the score corrections in a sentence on totals, and nothing when there are none', () => {
    const textOf = (fromCorrections: number) =>
      renderToStaticMarkup(
        <WhoScoredTable
          caption="Lyon Blades"
          rows={ROWS}
          fromCards={0}
          fromCorrections={fromCorrections}
          top={null}
          t={createTranslator(getMessages('en'))}
        />,
      );
    expect(textOf(-2)).toContain('From score corrections: -2');
    expect(textOf(0)).not.toContain('From');
  });
});
