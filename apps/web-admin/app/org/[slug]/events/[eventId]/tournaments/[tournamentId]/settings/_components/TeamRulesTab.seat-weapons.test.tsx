import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { openEventPage, refused, type, type OpenedPage } from '../../../../archived-page.fixtures';
import { TeamRulesTab } from './TeamRulesTab';

/**
 * The Team rules tab's one Save with the "Weapon per seat" block (slice 7c; Calls 69, 73). Marc set
 * a rating cap in June, then removed the weapon on the Tournament tab; in December he names seat 2 Rapier.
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
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };
const NEEDS_WEAPON =
  'Ratings are per weapon, and this tournament has none. Choose its weapon on the Tournament tab, or remove the rating rules.';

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
/** Marc's Tournament: a rating cap stored, no weapon, no label yet. */
const MARC = row({ weapon: null, team_rules: [CAP] });

const badRequest = (code: string, details: Record<string, unknown>) =>
  refused({
    ok: false,
    kind: 'http',
    status: 400,
    detail: 'Number 2: the weapon "Messer" is not an active catalog entry.',
    code,
    details,
    validationErrors: null,
  });

let page: OpenedPage;
afterEach(() => page.unmount());
const onDirtyChange = vi.fn();
const onRulesSaved = vi.fn();

async function open(
  read: Record<string, unknown>,
  options: { answer?: unknown; locale?: 'en' | 'fr' } = {},
) {
  onDirtyChange.mockClear();
  onRulesSaved.mockClear();
  page = await openEventPage(
    <TeamRulesTab
      tournamentId="t-1"
      readOnly={false}
      readOnlyWhy={undefined}
      onDirtyChange={onDirtyChange}
      onRulesSaved={onRulesSaved}
    />,
    { [TOURNAMENT]: read, [WEAPONS]: ACTIVE },
    { [`PATCH ${TOURNAMENT}`]: options.answer ?? read },
    { locale: options.locale ?? 'en' },
  );
}

const q = <T extends Element>(selector: string) => document.body.querySelector<T>(selector)!;
const text = () => document.body.textContent ?? '';
const sent = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PATCH')
    .map(([, , init]) => init?.body);
const lastDirty = () => onDirtyChange.mock.calls.at(-1)?.[0];
/** Number n's picker, in either language (its name is the block's own test). */
const picker = (n: number) =>
  document.body.querySelectorAll<HTMLSelectElement>('[data-testid="seat-weapons"] select')[n - 1]!;
const pick = (n: number, name: string) => act(() => type(picker(n), name));
/** A picker's field, found by its visible label ("Combattant 2"): the label, the select, the error. */
const fieldOf = (label: string) =>
  [...document.body.querySelectorAll('[data-testid="seat-weapons"] label')].find(
    (l) => l.textContent === label,
  )!.parentElement!;
async function tap(control: HTMLElement) {
  await act(async () => control.click());
  await page.settle();
}
const buttonOf = (label: RegExp) =>
  [...document.body.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''))!;
const save = () => tap(buttonOf(/^Save|^Enregistrer/));
const openBlock = () => tap(buttonOf(/^Name a weapon per seat|^Nommer une arme/));
const toggle = (kind: string) => q<HTMLButtonElement>(`[data-rule="${kind}"] [role="switch"]`);

describe("Marc's trap (Call 69): the body carries what moved", () => {
  it('a seat named, nothing else: exactly the seats, and the save is taken', async () => {
    await open(MARC);
    await openBlock();
    await pick(2, 'Rapier');
    await save();
    expect(sent()).toEqual([{ seatWeapons: [null, 'Rapier'] }]);
    expect(text()).toContain('Saved.');
  });

  it('a rules change only: exactly the rules, as before 7c', async () => {
    await open(row({ team_rules: [CAP] }));
    await tap(toggle('reserves'));
    await act(() => type(q('[data-rule="reserves"] input'), '1'));
    await save();
    expect(sent()).toEqual([{ teamRules: [{ kind: 'reserves', max: 1 }, CAP] }]);
  });

  it('both moved: both keys', async () => {
    await open(row({ team_rules: [CAP] }));
    await tap(toggle('reserves'));
    await act(() => type(q('[data-rule="reserves"] input'), '1'));
    await openBlock();
    await pick(1, 'Sabre');
    await save();
    expect(sent()).toEqual([
      { teamRules: [{ kind: 'reserves', max: 1 }, CAP], seatWeapons: ['Sabre'] },
    ]);
  });

  it('nothing moved: the rules, as before 7c', async () => {
    await open(row({ team_rules: [CAP], seat_weapons: ['Longsword'] }));
    await save();
    expect(sent()).toEqual([{ teamRules: [CAP] }]);
  });
});

describe('stored rules that cannot be read (Call 10, review pass 1)', () => {
  it('a seat change only: both parts sent, and the banner goes after the save', async () => {
    await open(row({ team_rules: {} }));
    expect(text()).toContain('The stored team rules cannot be read.');
    await openBlock();
    await pick(1, 'Rapier');
    await save();
    expect(sent()).toEqual([{ teamRules: [], seatWeapons: ['Rapier'] }]);
    expect(text()).not.toContain('The stored team rules cannot be read.');
  });

  it('readable rules and a seat change: the body has no rules, the banner is untouched', async () => {
    // A save that sends no rules repairs nothing: here there is nothing to repair, and nothing shows.
    await open(row({ team_rules: [CAP] }));
    await openBlock();
    await pick(1, 'Rapier');
    await save();
    expect(sent()).toEqual([{ seatWeapons: ['Rapier'] }]);
    expect(text()).not.toContain('cannot be read');
  });
});

describe('onRulesSaved: only a save that sent the rules (review pass 2)', () => {
  it('a seats-only save: not called', async () => {
    await open(row());
    await openBlock();
    await pick(1, 'Rapier');
    await save();
    expect(sent()).toEqual([{ seatWeapons: ['Rapier'] }]);
    expect(onRulesSaved).not.toHaveBeenCalled();
  });

  it('a rules save: called once', async () => {
    await open(row());
    await save();
    expect(onRulesSaved).toHaveBeenCalledTimes(1);
  });

  it('a save of both: called once', async () => {
    await open(row());
    await tap(toggle('reserves'));
    await act(() => type(q('[data-rule="reserves"] input'), '1'));
    await openBlock();
    await pick(1, 'Rapier');
    await save();
    expect(Object.keys(sent()[0] as object)).toEqual(['teamRules', 'seatWeapons']);
    expect(onRulesSaved).toHaveBeenCalledTimes(1);
  });
});

describe('Call 73: a rating rule and no weapon', () => {
  it('the warning shows at the read, and stays after a labels-only save', async () => {
    await open(MARC);
    expect(text()).toContain(NEEDS_WEAPON);
    await openBlock();
    await pick(2, 'Rapier');
    await save();
    expect(sent()).toEqual([{ seatWeapons: [null, 'Rapier'] }]);
    expect(text()).toContain(NEEDS_WEAPON);
  });

  it('a weapon stored: no warning', async () => {
    await open(row({ team_rules: [CAP] }));
    expect(text()).not.toContain(NEEDS_WEAPON);
  });
});

describe('the dirty guard watches the seats too', () => {
  it('a seat change reports dirty; a taken save reports clean', async () => {
    await open(row());
    expect(lastDirty()).toBe(false);
    await openBlock();
    await pick(2, 'Rapier');
    expect(lastDirty()).toBe(true);
    await save();
    expect(lastDirty()).toBe(false);
  });

  it('one shape: Fighter 3 set to Sabre, then back to None, reads clean', async () => {
    await open(row());
    await openBlock();
    await pick(3, 'Sabre');
    expect(lastDirty()).toBe(true);
    await pick(3, '');
    expect(lastDirty()).toBe(false);
  });
});

describe('a refused label, in the reader’s words', () => {
  const UNKNOWN = badRequest('seat_weapon_unknown', { seat: 2, value: 'Messer' });

  it('seat_weapon_unknown in French: under its picker, never the server’s English', async () => {
    await open(row({ seat_weapons: [null, 'Messer'] }), { answer: UNKNOWN, locale: 'fr' });
    await pick(1, 'Rapier');
    await save();
    const sentence =
      "Combattant 2 : « Messer » n'est plus dans la liste des armes. Choisissez-en une autre.";
    expect(fieldOf('Combattant 2').textContent).toContain(sentence);
    expect(fieldOf('Combattant 1').textContent).not.toContain(sentence);
    expect(text()).not.toContain('not an active catalog entry');
  });

  it('seat_weapon_unknown in English', async () => {
    await open(row({ seat_weapons: [null, 'Messer'] }), { answer: UNKNOWN });
    await pick(1, 'Rapier');
    await save();
    expect(text()).toContain(
      'Fighter 2: "Messer" is no longer in the weapon list. Pick another weapon.',
    );
  });

  // The Tournament turned individual meanwhile: a label is refused as a field of the other kind.
  it('entrant_kind_field on seatWeapons: the kind sentence, in English and French', async () => {
    const KIND = badRequest('entrant_kind_field', { field: 'seatWeapons' });
    await open(row(), { answer: KIND });
    await openBlock();
    await pick(1, 'Rapier');
    await save();
    expect(text()).toContain(
      "These settings do not fit this tournament's kind of entrant. Reload the page and try again.",
    );
    page.unmount();
    await open(row(), { answer: KIND, locale: 'fr' });
    await openBlock();
    await pick(1, 'Rapier');
    await save();
    expect(text()).toContain(
      'Ces réglages ne conviennent pas au type de participant de ce tournoi. Rechargez la page et réessayez.',
    );
    expect(text()).not.toContain('not an active catalog entry');
  });
});
