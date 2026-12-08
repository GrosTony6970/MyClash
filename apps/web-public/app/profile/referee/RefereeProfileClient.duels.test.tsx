// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchRenewingLogin } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import type { RefereeHistoryEntry } from '../../../src/lib/referee-tree';
import { RefereeProfileClient } from './RefereeProfileClient';

/**
 * Rita refereed two bouts (slice 6, B10d; call 37). Lyon Blades beat Paris Fers 2 duels to 1 in a
 * series of duels, its last duel lost 3–5: her history prints 2 and 1, never the last duel's
 * points. Anna beat Jeanne in a best-of-3 whose last round was 5–3: it prints 5 and 3, as before
 * (the anti-goal), though it has round wins too.
 */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  fetchRenewingLogin: vi.fn(),
}));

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
  vi.mocked(fetchRenewingLogin).mockReset();
});

const entry = (over: Partial<RefereeHistoryEntry>): RefereeHistoryEntry => ({
  matchId: 'm-1',
  role: 'arbitre_declarant',
  eventId: 'ev-1',
  eventName: 'Open 2027',
  tournamentId: 't-1',
  tournamentName: 'Team Open',
  weapon: 'longsword',
  scheduledAt: '2027-05-22T09:00:00Z',
  durationMs: 60_000,
  skillId: null,
  skillName: null,
  skillColor: null,
  phaseType: 'pool',
  poolNumber: 1,
  bracketRound: null,
  bracketSize: null,
  cards: { yellow: 0, red: 0, black: 0 },
  protests: 0,
  sideColors: null,
  coReferees: [],
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Fers',
  redScore: 3,
  blueScore: 5,
  winner: 'red',
  ...over,
});

async function show(history: RefereeHistoryEntry[]) {
  const stats = {
    totalMatches: history.length,
    averageRefereeTimeMs: 60_000,
    roles: { arbitre_declarant: history.length, arbitre_assesseur: 0, arbitre_table: 0 },
    cards: { yellow: 0, red: 0, black: 0 },
    bestBuddies: [],
    history,
  };
  vi.mocked(fetchRenewingLogin).mockResolvedValue({
    ok: true,
    json: async () => stats,
  } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <RefereeProfileClient apiUrl="https://api.example.test" />
      </I18nProvider>,
    ),
  );
  // Open the Event, its Tournament, then the Pool tier: the bouts are inside.
  for (let level = 0; level < 3; level += 1) {
    const closed = [...container.querySelectorAll('button[aria-expanded="false"]')];
    await act(async () => closed.forEach((button) => (button as HTMLButtonElement).click()));
  }
}

/** Each bout's two figures, red then blue (the score cell of each fighter's line). */
const figures = () =>
  [...container.querySelectorAll('li span.shrink-0.font-mono')].map((cell) => cell.textContent);

describe("a referee's history prints a duel bout's duels won", () => {
  it('Lyon beat Paris 2 duels to 1: 2 and 1, never the last duel’s 3 and 5', async () => {
    await show([entry({ redRoundWins: 2, blueRoundWins: 1, duels: true })]);
    expect(figures()).toEqual(['2', '1']);
  });

  it('an individual best-of-3 prints its last round’s points (the anti-goal)', async () => {
    await show([
      entry({
        redFighterName: 'Anna',
        blueFighterName: 'Jeanne',
        redScore: 5,
        blueScore: 3,
        redRoundWins: 1,
        blueRoundWins: 2,
        duels: false,
      }),
    ]);
    expect(figures()).toEqual(['5', '3']);
  });

  it('a bout whose scores are unknown shows a dash, duel bout or not', async () => {
    await show([entry({ redScore: null, blueScore: null, duels: true, redRoundWins: 2 })]);
    expect(figures()).toEqual(['-', '-']);
  });
});
