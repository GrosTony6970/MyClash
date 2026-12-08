// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { BracketLive } from './BracketLive';
import { PoolMatchesView } from './PoolMatchesView';
import type { BracketSlot } from './tournament-data';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The live refetch needs a websocket; these lists are drawn from one read.
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

/**
 * The public lists of a Tournament print a duel bout's duels won (slice 6 plan, call 37; B10c):
 * Lyon Blades beat Paris Rapiers 2 duels to 1, the last duel 3–5. A list is not live, so it never
 * prints the last duel's points. An individual best-of keeps its last round's points (the
 * anti-goal). The fields are the public reads' (`listBoardOf`, B10b).
 */
const BOARD = { redRoundWins: 2, blueRoundWins: 1, duels: true, currentRound: 3, duelCount: 3 };

const POOL_BOUT = {
  matchId: 'm-1',
  roundCode: 'LSW-P1-M1',
  status: 'completed',
  scheduledAt: null,
  redFighterName: 'Lyon Blades',
  redClubAbbrev: null,
  redRegistrationId: null,
  redSideId: 'team-lyon',
  redColour: 'teal',
  redScore: 3,
  blueFighterName: 'Paris Rapiers',
  blueClubAbbrev: null,
  blueRegistrationId: null,
  blueSideId: 'team-paris',
  blueColour: 'amber',
  blueScore: 5,
  winnerSideId: 'team-lyon',
  liceName: null,
  liceColorHex: null,
  ...BOARD,
};

const SLOT: BracketSlot = {
  id: 'slot-final',
  round: 1,
  position: 1,
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  redClubAbbrev: null,
  blueClubAbbrev: null,
  redScore: 3,
  blueScore: 5,
  winnerRegistrationId: null,
  redSideId: 'team-lyon',
  blueSideId: 'team-paris',
  winnerSideId: 'team-lyon',
  red: null,
  blue: null,
  status: 'completed',
  matchId: 'match-final',
  redRegistrationId: null,
  blueRegistrationId: null,
  source_a_ref: null,
  source_b_ref: null,
  liceName: null,
  referees: [],
  ...BOARD,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function draw(node: React.ReactNode, read: unknown = null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(read) })),
  );
  await act(async () => {
    root.render(<I18nProvider locale="en">{node}</I18nProvider>);
  });
  await act(async () => {});
}

/** The Pool list's two score cells of its one bout, red then blue. */
const poolScores = () =>
  [...container.querySelectorAll('tbody td.text-center.font-mono')].map((td) => td.textContent);

const poolRead = (bout: object) => ({
  tournamentId: 't-1',
  sideColors: { red: 'red', blue: 'blue' },
  timezone: 'Europe/Paris',
  pools: [{ poolId: 'p-1', poolName: 'Pool A', matches: [bout] }],
});

describe("the public Pool list's board", () => {
  it('prints a duel bout’s duels won', async () => {
    await draw(<PoolMatchesView eventSlug="e" tournamentSlug="t" teams />, poolRead(POOL_BOUT));
    expect(poolScores()).toEqual(['2', '1']);
  });

  it('an individual best-of keeps its last round (the anti-goal)', async () => {
    const bestOf = { ...POOL_BOUT, duels: false, duelCount: null };
    await draw(<PoolMatchesView eventSlug="e" tournamentSlug="t" teams />, poolRead(bestOf));
    expect(poolScores()).toEqual(['3', '5']);
  });
});

/** The bracket card's two score chips, red then blue. */
const cardScores = () =>
  [...container.querySelectorAll('span.font-mono.tabular-nums')].map((s) => s.textContent);

describe("the public bracket's board", () => {
  const bracket = (slot: BracketSlot) => (
    <BracketLive
      eventSlug="e"
      tournamentSlug="t"
      initialSlots={[slot]}
      bracketSize={2}
      rounds={1}
      weapon={null}
      teams
    />
  );

  it("carries a duel slot's duels won to the card", async () => {
    await draw(bracket(SLOT));
    expect(cardScores()).toEqual(['2', '1']);
  });

  it('an individual best-of keeps its last round (the anti-goal)', async () => {
    await draw(bracket({ ...SLOT, duels: false, duelCount: null }));
    expect(cardScores()).toEqual(['3', '5']);
  });
});
