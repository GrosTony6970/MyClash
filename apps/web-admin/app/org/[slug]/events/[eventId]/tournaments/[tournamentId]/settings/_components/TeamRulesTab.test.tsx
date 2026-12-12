import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import {
  FAILED_READ,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../../../archived-page.fixtures';
import { TeamRulesTab } from './TeamRulesTab';

/**
 * The "Team rules" tab (slice 7a T9; Calls 10, 21, 39, 40; rulings 1315, 1316). Marc runs a team
 * Tournament (longsword, default size 3); his co-organiser reads the page in French.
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
const SAVE = `PATCH ${TOURNAMENT}`;
const DUELS = {
  pool: { count: 4, fightAll: true },
  bracket: { count: 4, fightAll: true },
  finals: { count: 3, fightAll: true },
};

/** The Tournament as the tab reads it: team rules over none, default size 3, no series. */
const row = (over: Record<string, unknown> = {}) => ({
  id: 't-1',
  entrant_kind: 'team',
  weapon: 'Longsword',
  team_default_size: 3,
  team_rules: [],
  ruleset_config: {},
  ...over,
});

/** A refused save, as `apiRequest` answers a 400. */
const badRequest = (code: string, details: Record<string, unknown>, errors?: string[]) =>
  refused({
    ok: false,
    kind: 'http',
    status: 400,
    detail: 'An English sentence from the server.',
    code,
    details,
    validationErrors: errors ?? null,
  });

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(
  read: Record<string, unknown>,
  options: { answer?: unknown; locale?: 'en' | 'fr'; readOnly?: boolean } = {},
) {
  page = await openEventPage(
    <TeamRulesTab
      tournamentId="t-1"
      readOnly={options.readOnly ?? false}
      readOnlyWhy={undefined}
    />,
    { [TOURNAMENT]: read },
    { [SAVE]: options.answer ?? read },
    { locale: options.locale ?? 'en' },
  );
}

const q = <T extends Element>(selector: string) => document.body.querySelector<T>(selector)!;
const block = (kind: string) => q<HTMLElement>(`[data-rule="${kind}"]`);
const toggle = (kind: string) => block(kind).querySelector<HTMLButtonElement>('[role="switch"]')!;
const inputs = (kind: string) => [...block(kind).querySelectorAll<HTMLInputElement>('input')];
/** One number of a block: its input and what is said under it. */
const numberOf = (kind: string, field: string) =>
  block(kind).querySelector<HTMLElement>(`[data-field="${field}"]`)!;
const text = () => document.body.textContent ?? '';
/** The bodies of the saves the tab sent. */
const sent = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PATCH')
    .map(([, , init]) => init?.body);

async function tap(control: HTMLElement) {
  await act(async () => control.click());
  await page.settle();
}
const fill = (kind: string, values: string[]) =>
  act(() => inputs(kind).forEach((input, i) => type(input, values[i]!)));
const save = () =>
  tap(
    [...document.body.querySelectorAll('button')].find((b) =>
      /^Save|^Enregistrer/.test(b.textContent ?? ''),
    )!,
  );

describe('the form', () => {
  it('loads the stored rules and sends exactly the list typed, alone', async () => {
    await open(
      row({
        team_rules: [
          { kind: 'size', min: 3, max: 3 },
          { kind: 'reserves', max: 1 },
        ],
      }),
    );
    expect(toggle('size').getAttribute('aria-checked')).toBe('true');
    expect(inputs('size').map((input) => input.value)).toEqual(['3', '3']);
    expect(toggle('club_same').getAttribute('aria-checked')).toBe('false');
    fill('reserves', ['2']);
    await tap(toggle('club_same'));
    fill('club_same', ['2']);
    await save();
    expect(sent()).toEqual([
      {
        teamRules: [
          { kind: 'size', min: 3, max: 3 },
          { kind: 'reserves', max: 2 },
          { kind: 'club_same', min: 2 },
        ],
      },
    ]);
    // The tab has no default-size field (Call 39): each block holds its own numbers, nothing more.
    expect(['size', 'reserves', 'club_same'].map((kind) => inputs(kind).length)).toEqual([2, 1, 1]);
    expect(document.body.querySelectorAll('input')).toHaveLength(4);
  });

  it('a stored list that cannot be read: the banner, and an empty form (Call 10)', async () => {
    await open(row({ team_rules: {} }));
    expect(text()).toContain(
      'The stored team rules cannot be read. Save new ones to replace them.',
    );
    for (const kind of ['size', 'reserves', 'club_same', 'team_rating_total']) {
      expect(toggle(kind).getAttribute('aria-checked')).toBe('false');
    }
  });

  it('a read that fails: the error and a Retry, no form; Retry reads again', async () => {
    let asked = 0;
    const read = () => (++asked === 1 ? FAILED_READ : row());
    await open(read as never);
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load the rules.',
    );
    expect(document.body.querySelector('[data-rule]')).toBeNull();
    await tap(
      [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!,
    );
    expect(toggle('size')).not.toBeNull();
  });

  it('a stored empty list: no banner', async () => {
    await open(row());
    expect(text()).not.toContain('cannot be read');
  });

  it('closed when the saves are refused: no switch, no field, no Save', async () => {
    await open(row({ team_rules: [{ kind: 'reserves', max: 1 }] }), { readOnly: true });
    expect(toggle('size').matches(':disabled')).toBe(true);
    expect(inputs('reserves')[0]!.matches(':disabled')).toBe(true);
    const saveButton = [...document.body.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save changes',
    );
    expect(saveButton?.disabled).toBe(true);
  });

  it('says under the Club rules that only the seats count (ruling 1315)', async () => {
    await open(row({ team_rules: [{ kind: 'club_mixed', max: 2 }] }));
    expect(block('club_mixed').textContent).toContain(
      'Only the Fighters on seats count. A Reserve never counts.',
    );
  });

  it('the women rule (slice 7b): switched on, 1 typed, sent; its help line says unknown never counts', async () => {
    await open(row());
    await tap(toggle('women'));
    fill('women', ['1']);
    expect(block('women').textContent).toContain('Women on the seats, at least');
    expect(block('women').textContent).toContain(
      'Only the Fighters on seats count. A Fighter whose gender is not known is missing data, never a woman.',
    );
    await save();
    expect(sent()).toEqual([{ teamRules: [{ kind: 'women', min: 1 }] }]);
  });
});

describe('the cap counts the best max(size, most duels) members (ruling 1316)', () => {
  const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };
  const capLine = () => block('team_rating_total').textContent ?? '';

  // The count is the larger of the two, never a choice between them.
  it('size 3 to 3 and 4 duels: 4 best, because the series has more duels than seats', async () => {
    const rules = [{ kind: 'size', min: 3, max: 3 }, CAP];
    await open(row({ team_rules: rules, ruleset_config: { matchFormat: { teamDuels: DUELS } } }));
    expect(capLine()).toContain(
      "The cap adds each team's 4 best ratings: this series has 4 duels, more than its 3 seats.",
    );
  });

  it('the same in French', async () => {
    const rules = [{ kind: 'size', min: 3, max: 3 }, CAP];
    const read = row({ team_rules: rules, ruleset_config: { matchFormat: { teamDuels: DUELS } } });
    await open(read, { locale: 'fr' });
    expect(capLine()).toContain(
      'Le plafond additionne les 4 meilleures notes de chaque équipe : cette série a 4 duels, plus que ses 3 places.',
    );
  });

  it('size 3 to 4 and no duels: as many as its seats, never the default size', async () => {
    await open(row({ team_rules: [{ kind: 'size', min: 3, max: 4 }, CAP] }));
    expect(capLine()).toContain("The cap adds each team's best ratings: as many as its seats.");
  });

  it('size 3 to 4 and 4 duels: as many as its seats, and at least 4', async () => {
    const rules = [{ kind: 'size', min: 3, max: 4 }, CAP];
    await open(row({ team_rules: rules, ruleset_config: { matchFormat: { teamDuels: DUELS } } }));
    expect(capLine()).toContain(
      "The cap adds each team's best ratings: as many as its seats, and at least 4 for this series of duels.",
    );
  });

  it('size 3 to 3 and no duels: 3 best; and an unrated Fighter has its help line', async () => {
    await open(row({ team_rules: [{ kind: 'size', min: 3, max: 3 }, CAP] }));
    expect(capLine()).toContain("The cap adds each team's 3 best ratings.");
    expect(capLine()).toContain('Also a Fighter whose rating is older than two years.');
  });
});

describe("Call 39, Marc's two tabs: the rule 3 to 3, the default size 3", () => {
  const STORED = row({ team_rules: [{ kind: 'size', min: 3, max: 3 }] });
  const REFUSED = badRequest('team_default_size_outside_rule', { min: 4, max: 4, defaultSize: 3 });

  it('4 to 4 refused: the default size, the numbers and the three saves, in English', async () => {
    await open(STORED, { answer: REFUSED });
    fill('size', ['4', '4']);
    await save();
    expect(sent()).toEqual([{ teamRules: [{ kind: 'size', min: 4, max: 4 }] }]);
    expect(text()).toContain(
      'The default team size is 3: outside 4 to 4. First save a size rule that also holds 3, then change the default size on the Tournament tab, then save this rule.',
    );
    expect(text()).not.toContain('An English sentence from the server.');
  });

  it('the same in French, and never the server’s English', async () => {
    await open(STORED, { answer: REFUSED, locale: 'fr' });
    fill('size', ['4', '4']);
    await save();
    expect(text()).toContain(
      "La taille d'équipe par défaut est 3 : hors de 4 à 4. Enregistrez d'abord une règle de taille qui inclut aussi 3, puis changez la taille par défaut dans l'onglet Tournoi, puis enregistrez cette règle.",
    );
    expect(text()).not.toContain('An English sentence from the server.');
  });
});

describe('Call 40: the bounds are checked before the save, in the reader’s words', () => {
  it('"Au moins 4, au plus 3": the French order sentence under the block, nothing sent', async () => {
    await open(row(), { locale: 'fr' });
    await tap(toggle('size'));
    fill('size', ['4', '3']);
    await save();
    expect(block('size').textContent).toContain(
      "Taille de l'équipe : « Au moins » est au-dessus de « Au plus ».",
    );
    expect(sent()).toEqual([]);
  });

  it('Reserves 10: the French range "de 0 à 9" under its input, nothing sent', async () => {
    await open(row(), { locale: 'fr' });
    await tap(toggle('reserves'));
    fill('reserves', ['10']);
    await save();
    expect(numberOf('reserves', 'max').textContent).toContain(
      'Remplaçants, au plus, « Au plus » : un nombre entier de 0 à 9.',
    );
    expect(sent()).toEqual([]);
  });

  // The cap's two numbers have their own limits: each sentence says its own, under its input.
  it('the cap at 60000 and an unrated Fighter at 6000: two sentences, each its own limits', async () => {
    await open(row());
    await tap(toggle('team_rating_total'));
    fill('team_rating_total', ['60000', '6000']);
    await save();
    const atMost = 'Total rating, at most, "At most": a whole number from 0 to 50000.';
    const unrated =
      'Total rating, at most, "An unrated Fighter counts as": a whole number from 0 to 5000.';
    expect(numberOf('team_rating_total', 'max').textContent).toContain(atMost);
    expect(numberOf('team_rating_total', 'max').textContent).not.toContain(unrated);
    expect(numberOf('team_rating_total', 'unratedAs').textContent).toContain(unrated);
    expect(numberOf('team_rating_total', 'unratedAs').textContent).not.toContain(atMost);
    expect(sent()).toEqual([]);
  });

  it('a 400 with English validationErrors, read in French: the French bounds sentence only', async () => {
    const answer = badRequest('BAD_REQUEST', {}, ['min must be <= max']);
    await open(row({ team_rules: [{ kind: 'reserves', max: 1 }] }), { answer, locale: 'fr' });
    await save();
    expect(text()).toContain(
      "Un nombre d'une règle d'équipe est hors de ce que MyClash permet. Vérifiez chaque règle et enregistrez à nouveau.",
    );
    expect(text()).not.toContain('min must be <= max');
    expect(text()).not.toContain('An English sentence from the server.');
  });

  it('a co-organiser made the Tournament individual meanwhile: the kind sentence, not a bound', async () => {
    const answer = badRequest('entrant_kind_field', {});
    await open(row({ team_rules: [{ kind: 'reserves', max: 1 }] }), { answer });
    await save();
    expect(text()).toContain(
      "These settings do not fit this tournament's kind of entrant. Reload the page and try again.",
    );
    expect(text()).not.toContain('A number of a team rule is outside');
    expect(text()).not.toContain('An English sentence from the server.');
  });
});

describe('a rating rule with no weapon (the weapon removed later on the Tournament tab)', () => {
  it('Marc edits only the Reserves rule: refused, and the words name the way out', async () => {
    const rules = [
      { kind: 'reserves', max: 1 },
      { kind: 'team_rating_total', max: 4500, unratedAs: 1200 },
    ];
    const answer = badRequest('team_rule_needs_weapon', {});
    await open(row({ weapon: null, team_rules: rules }), { answer });
    fill('reserves', ['2']);
    await save();
    expect(text()).toContain(
      'Ratings are per weapon, and this tournament has none. Choose its weapon on the Tournament tab, or remove the rating rules.',
    );
  });
});
