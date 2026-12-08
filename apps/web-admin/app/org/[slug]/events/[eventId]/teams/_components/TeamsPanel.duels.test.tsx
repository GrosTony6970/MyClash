import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID } from '../../archived-page.fixtures';
import {
  LYON,
  READS,
  TEAMS,
  body,
  closePage,
  dialog,
  fill,
  open,
  press,
  sent,
} from '../teams-page.fixtures';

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
const region = () => body().querySelector('[data-testid="duel-seats-warning"]');
const lines = () => [...(region()?.querySelectorAll('p') ?? [])].map((p) => p.textContent);
/**
 * The region as drawn while no team is short: in the page, so its first warning is announced, but
 * empty and with no margin, so a relay team Tournament shows no gap above its table.
 */
const EMPTY_REGION = { role: 'status', text: '', lines: 0, className: 'm-0' };
const regionDrawn = () => {
  const drawn = region();
  return (
    drawn && {
      role: drawn.getAttribute('role'),
      text: drawn.textContent,
      lines: drawn.children.length,
      className: drawn.className,
    }
  );
};

describe('the Teams screen’s seats warning', () => {
  it('names a team with fewer seats than the most duels of a phase', async () => {
    await open(reads({ matchFormat: { teamDuels: DUELS } }));
    expect(lines()).toEqual(['Lyon Blades has 3 seats for 4 duels']);
    // The space below the warning is on its line; the region keeps no margin.
    expect(region()?.className).toBe('m-0');
    expect(region()?.querySelector('p')?.className).toContain('last:mb-4');
  });

  it('says it in French', async () => {
    await open(reads({ matchFormat: { teamDuels: DUELS } }), undefined, 'fr');
    expect(lines()).toEqual(['Lyon Blades a 3 places pour 4 duels']);
  });

  // The region stays, empty and with no margin: no gap above the table of a relay team Tournament.
  it('says nothing on a team Tournament without duels: an empty region, no margin', async () => {
    await open(reads({ matchFormat: {} }));
    expect(body().textContent).toContain('Lyon Blades');
    expect(regionDrawn()).toEqual(EMPTY_REGION);
  });

  it('keeps the region empty while every team has a seat for each duel', async () => {
    const three = { ...DUELS, bracket: { count: 3, fightAll: false } };
    await open(reads({ matchFormat: { teamDuels: three } }));
    expect(body().textContent).toContain('Lyon Blades');
    expect(regionDrawn()).toEqual(EMPTY_REGION);
  });

  // An archive restore copies the stored rules raw: a phase missing is no series (B11a review).
  it('says nothing, and still lists the teams, when the stored series lacks a phase', async () => {
    const { finals: _finals, ...noFinals } = DUELS;
    await open(reads({ matchFormat: { teamDuels: noFinals } }));
    expect(body().textContent).toContain('Lyon Blades');
    expect(regionDrawn()).toEqual(EMPTY_REGION);
  });

  // The panel's own list is read again after its writes: Lyon saved at 4 seats, the line goes.
  it('drops the line once Lyon’s size is saved at 4 in the Teams dialog', async () => {
    let lyonSeats = 3;
    await open({
      ...reads({ matchFormat: { teamDuels: DUELS } }),
      [TEAMS]: () => [{ ...LYON, size: lyonSeats }, PARIS],
    });
    expect(lines()).toEqual(['Lyon Blades has 3 seats for 4 duels']);

    lyonSeats = 4;
    const lyonRow = [...body().querySelectorAll('tr')].find((row) =>
      row.textContent?.includes('Lyon Blades'),
    )!;
    await press('Edit', lyonRow);
    await fill('team-size', '4');
    await press('Save', dialog()!);

    expect(sent.map((write) => write.method)).toEqual(['PUT', 'PATCH']);
    expect(regionDrawn()).toEqual(EMPTY_REGION);
  });
});
