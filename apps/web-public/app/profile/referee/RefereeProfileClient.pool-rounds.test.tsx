// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchRenewingLogin } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import type { RefereeHistoryEntry } from '../../../src/lib/referee-tree';
import { RefereeProfileClient } from './RefereeProfileClient';

/**
 * Rita refereed a bout of pool round 1 and one of pool round 2 of the same Tournament (S2 part 2's
 * named gap T19): her history shows one tier per round, and both count as Pool bouts.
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

const bout = (matchId: string, poolRound: number): RefereeHistoryEntry => ({
  matchId,
  role: 'arbitre_declarant',
  eventId: 'ev-1',
  eventName: 'Open 2027',
  tournamentId: 't-1',
  tournamentName: 'Longsword',
  weapon: 'longsword',
  scheduledAt: '2027-05-22T09:00:00Z',
  durationMs: 60_000,
  skillId: null,
  skillName: null,
  skillColor: null,
  phaseType: 'pool',
  poolNumber: poolRound === 1 ? 1 : 5,
  poolRound,
  bracketRound: null,
  bracketSize: null,
  cards: { yellow: 0, red: 0, black: 0 },
  protests: 0,
  sideColors: null,
  coReferees: [],
  redFighterName: 'Anna',
  blueFighterName: 'Jeanne',
  redScore: 5,
  blueScore: 3,
  winner: 'red',
});

async function show(locale: 'en' | 'fr') {
  const history = [bout('m-1', 1), bout('m-2', 2)];
  vi.mocked(fetchRenewingLogin).mockResolvedValue({
    ok: true,
    json: async () => ({
      totalMatches: 2,
      averageRefereeTimeMs: 60_000,
      roles: { arbitre_declarant: 2, arbitre_assesseur: 0, arbitre_table: 0 },
      cards: { yellow: 0, red: 0, black: 0 },
      bestBuddies: [],
      history,
    }),
  } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale={locale}>
        <RefereeProfileClient apiUrl="https://api.example.test" />
      </I18nProvider>,
    ),
  );
  // Open the Event, then its Tournament: the tiers are inside.
  for (let level = 0; level < 2; level += 1) {
    const closed = [...container.querySelectorAll('button[aria-expanded="false"]')];
    await act(async () => closed.forEach((button) => (button as HTMLButtonElement).click()));
  }
}

const tierLabels = () =>
  [...container.querySelectorAll('li button span.font-semibold')].map((span) => span.textContent);

describe("a referee's history of a Tournament with two pool rounds", () => {
  it('shows one tier per pool round, in English', async () => {
    await show('en');
    expect(tierLabels()).toEqual(['Pool round 1', 'Pool round 2']);
  });

  it('and in French', async () => {
    await show('fr');
    expect(tierLabels()).toEqual(['Tour de poules 1', 'Tour de poules 2']);
  });
});
