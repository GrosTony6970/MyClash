import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type, type OpenedPage } from '../../../../archived-page.fixtures';
import { TeamRulesTab } from './TeamRulesTab';

/**
 * The "Weapon per seat" block of the Team rules tab (slice 7c; Calls 69, 71, 74). Marc runs Team
 * Mixed (longsword, default size 3). The weapon list is read only once the block is open.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/t-1/settings',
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

const TOURNAMENT = '/api/v1/tournaments/t-1';
const WEAPONS = '/api/v1/weapons?active=true';
const ACTIVE = ['Longsword', 'Rapier', 'Sabre'].map((name) => ({
  id: name,
  slug: name.toLowerCase(),
  name,
  active: true,
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: 't-1',
  entrant_kind: 'team',
  weapon: 'Longsword',
  team_default_size: 3,
  team_rules: [],
  seat_weapons: [],
  ruleset_config: {},
  ...over,
});

let page: OpenedPage;
afterEach(() => page.unmount());
const onDirtyChange = vi.fn();

async function open(read: Record<string, unknown>) {
  onDirtyChange.mockClear();
  page = await openEventPage(
    <TeamRulesTab
      tournamentId="t-1"
      readOnly={false}
      readOnlyWhy={undefined}
      onDirtyChange={onDirtyChange}
    />,
    { [TOURNAMENT]: read, [WEAPONS]: ACTIVE },
    { [`PATCH ${TOURNAMENT}`]: read },
  );
}

/** How many times the tab fetched the weapon list (`useWeaponOptions`, a raw fetch). */
const weaponReads = () =>
  vi.mocked(globalThis.fetch).mock.calls.filter(([url]) => String(url).includes('/api/v1/weapons'))
    .length;
const block = () => document.body.querySelector<HTMLElement>('[data-testid="seat-weapons"]')!;
const pickers = () => [...block().querySelectorAll<HTMLSelectElement>('select')];
const button = (label: string) =>
  [...block().querySelectorAll('button')].find((b) => b.textContent === label);
async function press(label: string) {
  await act(async () => button(label)!.click());
  await page.settle();
}

describe('closed until needed (Calls 69, 71)', () => {
  it('no label stored: the title, the help line and the button; no weapon list read', async () => {
    await open(row());
    expect(block().textContent).toContain('Weapon per seat');
    expect(block().textContent).toContain(
      "A label only: the Teams screen, the tablet and the hall TV show it beside each number. A Reserve shows the label of the number she fights as. Scoring and the rating rules use the tournament's weapon.",
    );
    expect(pickers()).toHaveLength(0);
    expect(weaponReads()).toBe(0);

    await press('Name a weapon per seat');
    expect(weaponReads()).toBe(1);
    expect(pickers().map((p) => p.getAttribute('aria-label'))).toEqual([
      'Fighter 1: weapon',
      'Fighter 2: weapon',
      'Fighter 3: weapon',
    ]);
    expect([...pickers()[0]!.options].map((o) => o.textContent)).toEqual([
      'None',
      'Longsword',
      'Rapier',
      'Sabre',
    ]);
  });

  it('a stored list: open at the read, one weapon list read', async () => {
    await open(row({ seat_weapons: ['Longsword', null, 'Sabre'] }));
    expect(weaponReads()).toBe(1);
    expect(button('Name a weapon per seat')).toBeUndefined();
    expect(pickers().map((p) => p.value)).toEqual(['Longsword', '', 'Sabre']);
  });
});

describe('the pickers (Call 74)', () => {
  it('a stored label no longer in the weapon list stays listed, first, and chosen', async () => {
    await open(row({ seat_weapons: [null, 'Messer'] }));
    expect(pickers()[1]!.value).toBe('Messer');
    expect([...pickers()[1]!.options].map((o) => o.textContent)).toEqual([
      'None',
      'Messer',
      'Longsword',
      'Rapier',
      'Sabre',
    ]);
    // Only its own number keeps it.
    expect([...pickers()[0]!.options].map((o) => o.textContent)).not.toContain('Messer');
  });

  // Review C2 I1: the count reads the STORED list too, so a picker never vanishes under the cursor.
  it('default size 2, a stored list of 3, number 3 set to None: still 3 pickers, and dirty', async () => {
    await open(row({ team_default_size: 2, seat_weapons: ['Longsword', 'Rapier', 'Sabre'] }));
    expect(pickers()).toHaveLength(3);
    expect(onDirtyChange.mock.calls.at(-1)?.[0]).toBe(false);
    await act(() => type(pickers()[2]!, ''));
    expect(pickers()).toHaveLength(3);
    expect(pickers().map((p) => p.value)).toEqual(['Longsword', 'Rapier', '']);
    expect(onDirtyChange.mock.calls.at(-1)?.[0]).toBe(true);
  });

  it('a series of 4 duels in the bracket: 4 pickers over a default size of 3', async () => {
    const duels = {
      pool: { count: 3, fightAll: true },
      bracket: { count: 4, fightAll: true },
      finals: { count: 3, fightAll: true },
    };
    await open(row({ ruleset_config: { matchFormat: { teamDuels: duels } } }));
    await press('Name a weapon per seat');
    expect(pickers()).toHaveLength(4);
  });

  it('no default size: one picker once open', async () => {
    await open(row({ team_default_size: null }));
    await press('Name a weapon per seat');
    expect(pickers()).toHaveLength(1);
  });

  it('"Add a number" from 8 reaches 10, and is gone there', async () => {
    await open(row({ team_default_size: 8 }));
    await press('Name a weapon per seat');
    expect(pickers()).toHaveLength(8);
    await press('Add a number');
    await press('Add a number');
    expect(pickers()).toHaveLength(10);
    expect(pickers()[9]!.getAttribute('aria-label')).toBe('Fighter 10: weapon');
    expect(button('Add a number')).toBeUndefined();
  });
});
