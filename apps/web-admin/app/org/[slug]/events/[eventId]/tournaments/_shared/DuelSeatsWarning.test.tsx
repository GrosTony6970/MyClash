import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { DuelSeatsWarning } from './DuelSeatsWarning';

/**
 * The settings tab's seats warning (slice 6 plan, Q2, B11a; B11b mounts it beside the duel
 * fields). It reads the Tournament's teams by the Teams screen's read and warns of each team with
 * fewer seats than the most duels of a phase, from the counts as the form holds them. Lyon Blades
 * have 4 seats, Paris Rapiers 3, Nice Épées 1; the bracket fights 4 duels.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const team = (id: string, name: string, size: number) => ({
  id,
  tournamentId: 'tt-1',
  name,
  slug: id,
  size,
  seed: null,
  color: null,
  logoUrl: null,
  members: [],
  unchecked: true,
});
const READS = {
  '/api/v1/tournaments/tt-1/teams': [
    team('team-1', 'Lyon Blades', 4),
    team('team-2', 'Paris Rapiers', 3),
    team('team-3', 'Nice Épées', 1),
  ],
};
const DUELS = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 4, fightAll: false },
  finals: { count: 3, fightAll: false },
};
const lines = () =>
  [...document.body.querySelectorAll('[data-testid="duel-seats-warning"] p')].map(
    (p) => p.textContent,
  );

let page: OpenedPage;
afterEach(() => page.unmount());

describe('the settings’ seats warning', () => {
  it('names each team short of seats, one seat said as one', async () => {
    page = await openEventPage(<DuelSeatsWarning tournamentId="tt-1" teamDuels={DUELS} />, READS);
    expect(lines()).toEqual([
      'Paris Rapiers has 3 seats for 4 duels',
      'Nice Épées has 1 seat for 4 duels',
    ]);
  });

  it('says nothing while duels are off', async () => {
    page = await openEventPage(<DuelSeatsWarning tournamentId="tt-1" teamDuels={null} />, READS);
    expect(lines()).toEqual([]);
  });
});
