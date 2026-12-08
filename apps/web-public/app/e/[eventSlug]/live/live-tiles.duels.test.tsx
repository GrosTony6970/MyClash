// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import { NowLiveSection } from '../display/NowLiveSection';
import LivePage from './page';
import type { LiveMatch, LiveState } from './use-live-board';

/**
 * The two piste tiles of `live-state` by call 44 (slice 6 plan, B10c): the display hub's "Now live"
 * and the public live board. Lyon Blades lead Paris Rapiers 1 duel to 0 and fight duel 2 of 3 at
 * 3–2: a tile shows the running duel's points with the duel pill. An individual best-of keeps its
 * score, as today (the anti-goal). The board's read is stood in.
 */
const DUEL_BOUT: LiveMatch = {
  id: 'm-1',
  roundCode: 'LSW-P1-M1',
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  scheduledAt: null,
  status: 'running',
  tournamentName: 'Team Longsword',
  redScore: 3,
  blueScore: 2,
  redRoundWins: 1,
  blueRoundWins: 0,
  duels: true,
  currentRound: 2,
  duelCount: 3,
};

let state: LiveState;
const stateOf = (runningMatch: LiveMatch): LiveState => ({
  currentBlock: null,
  nextBlock: null,
  lices: [{ lice: { id: 'l-1', name: 'Piste 1', sortOrder: 1 }, runningMatch, nextMatch: null }],
  timezone: 'Europe/Paris',
});

vi.mock('./use-live-board', () => ({
  useLiveBoard: () => ({ state, loading: false, freshness: { kind: 'live' } }),
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'e' }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children?: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

function draw(node: ReactNode, runningMatch: LiveMatch) {
  state = stateOf(runningMatch);
  document.body.innerHTML = renderToStaticMarkup(<I18nProvider locale="en">{node}</I18nProvider>);
  return {
    text: document.body.textContent ?? '',
    pill: document.querySelector('[data-testid="duel-pill"]')?.textContent ?? null,
  };
}

const SURFACES: Array<[string, () => ReactNode, string]> = [
  ['the display hub’s "Now live"', () => <NowLiveSection eventSlug="e" lices={[]} />, '3 – 2'],
  ['the public live board', () => <LivePage />, '3–2'],
];

describe.each(SURFACES)('%s', (_, node, points) => {
  it('a running duel bout: its duel’s points and the pill', () => {
    const tile = draw(node(), DUEL_BOUT);
    expect(tile.text).toContain(points);
    expect(tile.pill).toBe('Duel 2 of 3 · 1–0');
  });

  it('an individual best-of keeps its score, with no pill (the anti-goal)', () => {
    const tile = draw(node(), { ...DUEL_BOUT, duels: false, duelCount: null });
    expect(tile.text).toContain(points);
    expect(tile.pill).toBeNull();
  });
});
