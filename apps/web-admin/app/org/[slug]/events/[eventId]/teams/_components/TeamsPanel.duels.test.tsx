import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID } from '../../archived-page.fixtures';
import { LYON, READS, TEAMS, body, closePage, open } from '../teams-page.fixtures';

/**
 * The Teams screen warns of a team with fewer seats than duels (slice 6 plan, Q2, B11a). The team
 * Tournament fights 3 duels in its Pools, 4 in its bracket and 3 in its finals. Lyon Blades have 3
 * seats, Paris Rapiers 4: Lyon are one seat short in the bracket, Paris are not. The series of duels
 * is read from the Tournament's stored rules on the Event's list.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/teams',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

afterEach(closePage);

const LIST = `/api/v1/events/${EVENT_ID}/tournaments`;
const TEAM_TOURNAMENT = READS[LIST][1]!;
const PARIS = { ...LYON, id: 'team-2', name: 'Paris Rapiers', slug: 'paris-rapiers', size: 4 };
const DUELS = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 4, fightAll: false },
  finals: { count: 3, fightAll: false },
};

/** The Teams page with the team Tournament's stored rules `config`, and Lyon and Paris. */
const reads = (config: unknown) => ({
  ...READS,
  [LIST]: [{ ...TEAM_TOURNAMENT, ruleset_config: config }],
  [TEAMS]: [LYON, PARIS],
});
const lines = () =>
  [...body().querySelectorAll('[data-testid="duel-seats-warning"] p')].map((p) => p.textContent);

describe('the Teams screen’s seats warning', () => {
  it('names a team with fewer seats than the most duels of a phase', async () => {
    await open(reads({ matchFormat: { teamDuels: DUELS } }));
    expect(lines()).toEqual(['Lyon Blades has 3 seats for 4 duels']);
  });

  it('says it in French', async () => {
    await open(reads({ matchFormat: { teamDuels: DUELS } }), undefined, 'fr');
    expect(lines()).toEqual(['Lyon Blades a 3 places pour 4 duels']);
  });

  it('says nothing on a team Tournament without duels', async () => {
    await open(reads({ matchFormat: {} }));
    expect(body().textContent).toContain('Lyon Blades');
    expect(lines()).toEqual([]);
  });
});
