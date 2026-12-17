import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { openEventPage, refused, type, type OpenedPage } from '../../../../archived-page.fixtures';
import { TeamRulesTab } from './TeamRulesTab';

/**
 * The Team rules tab's "Armoury" block (armoury plan, Task 2.4; rulings 1406, 1421, 1422; calls 3,
 * 11). Léa's "Team Multi-weapon" lists 4 longswords and 2 of her own "Sidesword + rotella". The
 * tab's one Save sends what moved; a Tournament holds an Armoury or a weapon per seat, never both.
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
const ACTIVE = ['Longsword', 'Rapier'].map((name) => ({
  id: name,
  slug: name.toLowerCase(),
  name,
  active: true,
}));
const STOCK = [
  { name: 'Longsword', count: 4 },
  { name: 'Sidesword + rotella', count: 2 },
];

const row = (over: Record<string, unknown> = {}) => ({
  id: 't-1',
  entrant_kind: 'team',
  weapon: 'Longsword',
  team_default_size: 3,
  team_rules: [],
  seat_weapons: [],
  armoury: null,
  ruleset_config: {},
  ...over,
});

const badRequest = (code: string, details: Record<string, unknown> | null) =>
  refused({
    ok: false,
    kind: 'http',
    status: 400,
    detail: 'server English',
    code,
    details,
    validationErrors: null,
  });

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(read: Record<string, unknown>, answer?: unknown) {
  page = await openEventPage(
    <TeamRulesTab tournamentId="t-1" readOnly={false} readOnlyWhy={undefined} />,
    { [TOURNAMENT]: read, [WEAPONS]: ACTIVE },
    { [`PATCH ${TOURNAMENT}`]: answer ?? read },
    { locale: 'en' },
  );
}

const q = <T extends Element>(selector: string) => document.body.querySelector<T>(selector);
const text = () => document.body.textContent ?? '';
const sent = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PATCH')
    .map(([, , init]) => init?.body);
async function tap(control: HTMLElement) {
  await act(async () => control.click());
  await page.settle();
}
const buttonOf = (label: RegExp) =>
  [...document.body.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''))!;
const save = () => tap(buttonOf(/^Save/));
const armourySwitch = () => q<HTMLButtonElement>('[data-testid="armoury"] [role="switch"]')!;
/** Row n's name and count. */
const fieldsOf = (n: number) =>
  document.body.querySelectorAll<HTMLInputElement>(`[data-armoury-row="${n}"] input`);
async function fill(n: number, name: string, count: string) {
  const [nameField, countField] = fieldsOf(n);
  await act(() => type(nameField!, name));
  await act(() => type(countField!, count));
}
/** The sentence under the Armoury's rows (the toast says it too: this one is the block's). */
const blockAlert = () => q('[data-testid="armoury"] [role="alert"]')?.textContent ?? null;
const seatsFieldset = () => q<HTMLFieldSetElement>('[data-testid="seat-weapons"] fieldset')!;

describe('the Armoury on the Team rules tab', () => {
  it('switched on with two weapons: the PATCH is exactly the Armoury', async () => {
    await open(row());
    await tap(armourySwitch());
    await fill(1, 'Longsword', '4');
    await tap(buttonOf(/^Add a weapon/));
    await fill(2, 'Sidesword + rotella', '2');
    expect(text()).toContain('2 types, 6 weapons');
    await save();
    expect(sent()).toEqual([{ armoury: STOCK }]);
    expect(text()).toContain('Saved.');
  });

  it('switched off: the PATCH is null', async () => {
    await open(row({ armoury: STOCK }));
    expect(fieldsOf(1)[0]!.value).toBe('Longsword');
    await tap(armourySwitch());
    await save();
    expect(sent()).toEqual([{ armoury: null }]);
  });

  it('untouched: the PATCH sends no armoury key', async () => {
    await open(row({ armoury: STOCK }));
    await save();
    expect(sent()).toEqual([{ teamRules: [] }]);
  });

  it('switched on and left empty: the empty sentence, nothing sent', async () => {
    await open(row());
    await tap(armourySwitch());
    await save();
    expect(sent()).toEqual([]);
    expect(text()).toContain('Add at least one weapon, or switch the Armoury off.');
  });
});

describe('an Armoury or a weapon per seat, never both', () => {
  it('a stored weapon per seat: the switch is closed, and says why', async () => {
    await open(row({ seat_weapons: ['Rapier'] }));
    expect(armourySwitch().disabled).toBe(true);
    expect(text()).toContain('A weapon per seat is set. Remove it to use the Armoury.');
  });

  it('a stored Armoury: the weapon per seat is closed, says why, and is never sent', async () => {
    await open(row({ armoury: STOCK }));
    expect(seatsFieldset().disabled).toBe(true);
    expect(text()).toContain('The Armoury is on: a weapon per seat cannot be set beside it.');
    await fill(2, 'Sidesword + rotella', '3');
    await save();
    expect(sent()).toEqual([
      {
        armoury: [
          { name: 'Longsword', count: 4 },
          { name: 'Sidesword + rotella', count: 3 },
        ],
      },
    ]);
  });

  it('the Armoury switched on, not yet saved: the weapon per seat is closed too', async () => {
    await open(row());
    expect(seatsFieldset().disabled).toBe(false);
    await tap(armourySwitch());
    expect(seatsFieldset().disabled).toBe(true);
  });
});

describe("the server's refusals, in the Armoury's own words", () => {
  it('a name twice: its row, not the rules bound sentence', async () => {
    await open(row(), badRequest('armoury_duplicate', { index: 1 }));
    await tap(armourySwitch());
    await fill(1, 'Long sword', '4');
    await tap(buttonOf(/^Add a weapon/));
    await fill(2, 'Longsword', '2');
    await save();
    expect(blockAlert()).toBe('Weapon 2 is already in the Armoury.');
    expect(text()).not.toContain('outside what MyClash allows');
  });

  it('a weapon per seat saved meanwhile in another tab: its own sentence', async () => {
    await open(row(), badRequest('armoury_with_seat_weapons', null));
    await tap(armourySwitch());
    await fill(1, 'Longsword', '4');
    await save();
    expect(blockAlert()).toBe(
      'This tournament has a weapon per seat now. Remove it to use the Armoury, or switch the Armoury off.',
    );
  });
});
