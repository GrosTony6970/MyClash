// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoutDuel, BoutScorers, TeamScorers } from '@myclash/types/public-team';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { mapMatchRow } from './match-row';
import { WhoScored } from './who-scored';

/**
 * The duels of a completed series of duels on the bout page (slice 6 plan, call 35; D8), above
 * "who scored"'s tables, from its `duels` (T9). Lyon Blades (red) beat Paris Rapiers (blue) 2 duels
 * to 1. A relay bout has no `duels`: no list, the tables as today (`who-scored.test.tsx`).
 */
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fighter = (name: string | null, position: number | null) => ({
  name,
  position,
  removed: false,
});

const duel = (over: Partial<BoutDuel> & Pick<BoutDuel, 'duel'>): BoutDuel => ({
  red: fighter('Anna Martin', 1),
  blue: fighter('Xavier Roux', 1),
  redScore: 5,
  blueScore: 2,
  winner: 'red',
  lost: null,
  extra: false,
  ...over,
});

/** 1 Anna 5–2 Xavier, 2 Ben 3–5 Yves, 3 Chloé 5–4 Zoé. */
const STORY: BoutDuel[] = [
  duel({ duel: 1 }),
  duel({
    duel: 2,
    red: fighter('Ben Martin', 2),
    blue: fighter('Yves Roux', 2),
    redScore: 3,
    blueScore: 5,
    winner: 'blue',
  }),
  duel({
    duel: 3,
    red: fighter('Chloé Martin', 3),
    blue: fighter('Zoé Roux', 3),
    redScore: 5,
    blueScore: 4,
  }),
];

const team = (name: string): TeamScorers => ({
  rows: [
    {
      name,
      position: 1,
      removed: false,
      fighterSlug: null,
      byRound: [{ round: 1, scored: 5, taken: 2 }],
      scored: 5,
      taken: 2,
    },
  ],
  fromCards: [{ round: 1, points: 0 }],
  top: { scored: 5, names: [name] },
});

const scorers = (duels: BoutDuel[] | null): BoutScorers => ({
  rounds: [{ round: 1, red: 5, blue: 2, zeroed: false }],
  roundsWon: { red: 2, blue: 1 },
  red: team('Anna Martin'),
  blue: team('Xavier Roux'),
  duels,
});

const COMPLETED = mapMatchRow({
  id: 'm-1',
  status: 'completed',
  red_score: 5,
  blue_score: 4,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
});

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

async function show(answer: BoutScorers, blueName = 'Paris Rapiers') {
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <WhoScored
          matchId="m-1"
          match={COMPLETED}
          live={{ exchanges: 12, cards: 0 }}
          initial={answer}
          redName="Lyon Blades"
          blueName={blueName}
        />
      </I18nProvider>,
    ),
  );
}

const lines = () =>
  [...container.querySelectorAll('[data-testid="bout-duel"]')].map((line) => line.textContent);
const bold = () =>
  [...container.querySelectorAll('ol .font-bold')].map((score) => score.textContent);

describe('the duels of a completed series, on the bout page', () => {
  it('lists the three duels in order, the winner’s score bold, above the tables', async () => {
    await show(scorers(STORY));

    expect(container.querySelector('h3')?.textContent).toBe('Duels');
    expect(lines()).toEqual([
      '1Anna Martin5–2Xavier Roux',
      '2Ben Martin3–5Yves Roux',
      '3Chloé Martin5–4Zoé Roux',
    ]);
    expect(bold()).toEqual(['5', '5', '5']);
    const list = container.querySelector('ol');
    const firstTable = container.querySelector('table');
    expect(list?.compareDocumentPosition(firstTable!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('says a duel lost by "Duel lost", with its hits; and one nobody came to', async () => {
    const lost = duel({ duel: 2, redScore: 3, blueScore: 3, winner: 'red', lost: 'blue' });
    const both = duel({ duel: 3, redScore: 0, blueScore: 0, winner: null, lost: 'both' });

    await show(scorers([STORY[0]!, lost, both]));

    expect(lines()[1]).toBe('2Anna Martin3–3Xavier RouxParis Rapiers lost this duel');
    expect(lines()[2]).toBe('3Anna Martin0–0Xavier RouxDrawn: lost by both');
    // A drawn duel has no bold score.
    expect(bold()).toEqual(['5', '3']);
  });

  it('names the extra duel, and "—" for a side with no number', async () => {
    const extra = duel({ duel: 4, extra: true, blue: fighter(null, null) });

    await show(scorers([...STORY, extra]));

    expect(lines()[3]).toBe('Extra duelAnna Martin5–2—');
  });

  it('says "Fighter 2" for a team with no names (Lille)', async () => {
    const lille = duel({ duel: 2, blue: fighter(null, 2), winner: 'blue', redScore: 1 });

    await show(scorers([STORY[0]!, lille]), 'Lille');

    expect(lines()[1]).toBe('2Anna Martin1–2Fighter 2');
  });

  it('draws no list on a relay bout (`duels: null`): the tables as today', async () => {
    await show(scorers(null));

    expect(container.querySelector('h3')).toBeNull();
    expect(lines()).toEqual([]);
    expect([...container.querySelectorAll('caption')].map((c) => c.textContent)).toEqual([
      'Lyon Blades',
      'Paris Rapiers',
    ]);
  });

  it('lists the duels of two teams with no names, which have no table', async () => {
    await show({ ...scorers(STORY), red: null, blue: null });

    expect(lines()).toHaveLength(3);
    expect(container.querySelector('table')).toBeNull();
  });
});
