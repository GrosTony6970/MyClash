import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID } from '../../archived-page.fixtures';
import { teamTournamentOf } from '../team-form';
import { LYON, READS, TEAMS, body, closePage, dialog, open, press } from '../teams-page.fixtures';

/**
 * The weapon per seat on the Teams screen (slice 7c; rulings 1317, 1334; Call 62). Team Longsword
 * names number 1 Longsword, 2 Rapier, 3 Sabre. Lyon seats Anna, Ben and Chloé; Dan is a Reserve.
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
const member = (personId: string, name: string, position: number | null) => ({
  personId,
  name,
  position,
  captain: false,
  checked: true,
});
const LYON_NAMED = {
  ...LYON,
  members: [
    member('p-anna', 'Anna', 1),
    member('p-ben', 'Ben', 2),
    member('p-chloe', 'Chloé', 3),
    member('p-dan', 'Dan', null),
  ],
};

/** The Teams page with the team Tournament's stored labels `seatWeapons`. */
const reads = (seatWeapons: unknown) => ({
  ...READS,
  [LIST]: [{ ...TEAM_TOURNAMENT, seat_weapons: seatWeapons }],
  [TEAMS]: [LYON_NAMED],
});
const line = () => body().querySelector('[data-testid="seat-weapons-line"]');
const rowsOf = (testId: string) => [
  ...(dialog()?.querySelectorAll<HTMLElement>(`[data-testid="${testId}"] > li`) ?? []),
];
const weaponOf = (row: HTMLElement | undefined) =>
  row?.querySelector('[data-testid="seat-weapon"]')?.textContent ?? null;

describe('the Tournament read (`teamTournamentOf`)', () => {
  it('a junk list is no label; a list is read through its one reader', () => {
    const row = { id: 'tt-1', name: 'Team', entrant_kind: 'team' };
    expect(teamTournamentOf({ ...row, seat_weapons: 'Longsword' })?.seatWeapons).toEqual([]);
    expect(teamTournamentOf({ ...row, seat_weapons: [' Rapier ', '', null] })?.seatWeapons).toEqual(
      ['Rapier'],
    );
  });
});

describe('the line above the table', () => {
  it('names each number with a label', async () => {
    await open(reads(['Longsword', 'Rapier', 'Sabre']));
    expect(line()?.textContent).toBe('Weapon per seat: 1 Longsword · 2 Rapier · 3 Sabre.');
  });

  it('leaves out a number with no label, in French too', async () => {
    await open(reads(['Longsword', null, 'Sabre']), undefined, 'fr');
    expect(line()?.textContent).toBe('Arme par place : 1 Longsword · 3 Sabre.');
  });

  it('no label: no line', async () => {
    await open(reads([]));
    expect(body().textContent).toContain('Lyon Blades');
    expect(line()).toBeNull();
  });
});

describe('the team dialog', () => {
  it("Lyon's seats show their number's label; Dan, a Reserve, shows none", async () => {
    await open(reads(['Longsword', 'Rapier', 'Sabre']));
    const lyonRow = [...body().querySelectorAll('tr')].find((row) =>
      row.textContent?.includes('Lyon Blades'),
    )!;
    await press('Edit', lyonRow);
    const seats = rowsOf('team-seats');
    const seat2 = seats.find((row) => row.textContent?.includes('Fighter 2'));
    expect(seat2?.textContent).toContain('Ben');
    expect(weaponOf(seat2)).toBe('Rapier');
    expect(seats.map(weaponOf)).toEqual(['Longsword', 'Rapier', 'Sabre']);
    const reserves = rowsOf('team-reserves');
    expect(reserves.map((row) => row.textContent?.includes('Dan'))).toEqual([true]);
    expect(weaponOf(reserves[0])).toBeNull();
  });

  it("a new team's seat list shows Rapier at Fighter 2", async () => {
    await open(reads([null, 'Rapier']));
    await press('Add a team');
    const seats = rowsOf('team-seats');
    expect(seats.map((row) => row.textContent)).toEqual([
      'Fighter 1',
      'Fighter 2Rapier',
      'Fighter 3',
      'Fighter 4',
    ]);
    expect(weaponOf(seats[1])).toBe('Rapier');
  });
});
