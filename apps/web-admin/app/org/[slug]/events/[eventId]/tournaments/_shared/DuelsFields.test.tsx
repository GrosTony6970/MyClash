import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import {
  EFFECTIVE_RULES,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
} from '../[tournamentId]/settings/page.fixtures';
import { openTab } from '../[tournamentId]/settings/page.rules.fixtures';
import { Step3MatchRules } from '../new/_wizard/Step3MatchRules';

/**
 * The organiser picks the "Series of duels" card (slice 6 plan, B11b; rulings 1239, 1240, 1245;
 * calls 1, 38; wizard plan, decision 8). Lyon Blades and Paris Rapiers enter the team Open, 4
 * seats by default. The card offers 4 duels per phase (the default team size, else 3), the Pools
 * fighting all, the bracket and the finals stopping when decided; it says the length to plan and
 * that HEMA Ratings takes no duel. A duel is one round: the card sets one round in every phase and
 * drops a swap rule (the fields it hides), and the best-of selectors hide. A mix stored through the
 * API (duels beside best-of 3, or beside a swap rule) stays shown with its refusal, Next held. An
 * individual Tournament shows none of it.
 */
// The settings page reads its Tournament from the route; the wizard from `?id=`.
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=3'),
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

let page: OpenedPage;
afterEach(() => page.unmount());

const TOURNAMENT = '/api/v1/tournaments/t-1';
const TEAMS = `${TOURNAMENT}/teams`;
const team = (id: string, name: string, size: number) => ({
  id,
  tournamentId: 't-1',
  name,
  slug: id,
  size,
  seed: null,
  color: null,
  logoUrl: null,
  members: [],
  unchecked: true,
  composition: null,
});
const DUELS_4 = {
  pool: { count: 4, fightAll: true },
  bracket: { count: 4, fightAll: false },
  finals: { count: 4, fightAll: false },
};
const SECONDS = { who: 'together', count: 'seconds', every: 30 } as const;

/** Step 3 of a Tournament of `kind` holding `format`, `row` over its row. */
async function openStep(
  kind: 'team' | 'individual',
  format: Record<string, unknown> = {},
  options: { row?: Record<string, unknown>; locale?: 'en' | 'fr' } = {},
) {
  const row = {
    ...TOURNAMENT_ROW,
    entrant_kind: kind,
    team_default_size: 4,
    ...options.row,
    effectiveRules: { ...EFFECTIVE_RULES, matchFormat: normalizeMatchFormatConfig(format) },
  };
  page = await openEventPage(
    <Step3MatchRules
      tournamentId="t-1"
      onFinish={async () => {}}
      onBack={() => {}}
      readOnly={false}
    />,
    {
      ...TOURNAMENT_READS,
      [TOURNAMENT]: row,
      [TEAMS]: [team('team-1', 'Lyon Blades', 4), team('team-2', 'Paris Rapiers', 3)],
    },
    { [`PATCH ${TOURNAMENT}`]: row },
    { locale: options.locale },
  );
}

const text = () => document.body.textContent ?? '';
const labels = () => [...document.querySelectorAll('label')].map((l) => l.textContent);
/** A team bout card's radio, by the card's title; null when there is no such card. */
const card = (title: string) =>
  [...document.querySelectorAll('label')]
    .find((l) => l.textContent?.startsWith(title))
    ?.querySelector<HTMLInputElement>('input[type="radio"]') ?? null;
/** One phase's group of fields, by its legend. */
const phase = (legend: string) =>
  [...document.querySelectorAll('fieldset')].find(
    (f) => f.querySelector('legend')?.textContent === legend,
  )!;
const countOf = (legend: string) => phase(legend).querySelector('select')!;
const modeOf = (legend: string) =>
  [...phase(legend).querySelectorAll('label')].find((l) => l.querySelector('input')?.checked)
    ?.textContent;
const next = () => [...document.querySelectorAll('button')].at(-1)!;
const patches = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PATCH')
    .map(([, , init]) => JSON.parse(JSON.stringify(init?.body)) as Record<string, unknown>);

async function click(element: HTMLElement) {
  await act(async () => element.click());
  await page.settle();
}
async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const BEST_OF = ['Pool best-of', 'Bracket best-of', 'Finals best-of'];
const bestOfShown = () => BEST_OF.filter((label) => labels().some((l) => l?.startsWith(label)));

describe('the series of duels on the wizard’s Step 3', () => {
  it('draws nothing on an individual Tournament: its best-of as today', async () => {
    await openStep('individual');
    expect(card('Series of duels')).toBeNull();
    expect(text()).not.toContain('Series of duels');
    expect(bestOfShown()).toEqual(BEST_OF);
  });

  it('is Relay on a team Tournament holding none: no phase, no line, the best-of shown', async () => {
    await openStep('team');
    expect(card('Relay')?.checked).toBe(true);
    expect(card('Series of duels')?.checked).toBe(false);
    expect(text()).toContain('duel N is seat N against seat N');
    expect(text()).not.toContain('HEMA Ratings');
    expect(bestOfShown()).toEqual(BEST_OF);
  });

  it('picked: the team size per phase, the Pools fight all, the lines, best-of hidden', async () => {
    await openStep('team');
    await click(card('Series of duels')!);

    expect(
      ['Duels in the Pools', 'Duels in the bracket', 'Duels in the finals'].map(
        (l) => countOf(l).value,
      ),
    ).toEqual(['4', '4', '4']);
    expect(modeOf('Duels in the Pools')).toBe('Fight all duels');
    expect(modeOf('Duels in the bracket')).toBe('Stop when decided');
    expect(modeOf('Duels in the finals')).toBe('Stop when decided');
    expect(text()).toContain('4 duels: plan about 4 times the bout length.');
    expect(text()).toContain('Duels are not sent to HEMA Ratings.');
    // B11a's warning, from the teams read: Paris has 3 seats.
    expect(text()).toContain('Paris Rapiers has 3 seats for 4 duels');
    expect(bestOfShown()).toEqual([]);

    await click(next());
    expect(patches()).toEqual([
      { rulesetConfig: { matchFormat: { teamDuels: DUELS_4 } }, wizardStep: 3 },
    ]);
  });

  it('counts 3 per phase with no default team size', async () => {
    await openStep('team', {}, { row: { team_default_size: null } });
    await click(card('Series of duels')!);
    expect(countOf('Duels in the Pools').value).toBe('3');
    expect(text()).toContain('3 duels: plan about 3 times the bout length.');
  });

  it('the hint counts the largest phase', async () => {
    await openStep('team', { teamDuels: DUELS_4 });
    await choose(countOf('Duels in the finals'), '7');
    expect(text()).toContain('7 duels: plan about 7 times the bout length.');
  });

  it('a change of one phase is sent alone', async () => {
    await openStep('team', { teamDuels: DUELS_4 });
    await choose(countOf('Duels in the bracket'), '5');
    await click(next());
    expect(patches()).toEqual([
      { rulesetConfig: { matchFormat: { teamDuels: { bracket: { count: 5 } } } }, wizardStep: 3 },
    ]);
  });

  it('Relay picked instead: sends null, and the best-of comes back', async () => {
    await openStep('team', { teamDuels: DUELS_4 });
    expect(bestOfShown()).toEqual([]);
    await click(card('Relay')!);
    expect(bestOfShown()).toEqual(BEST_OF);
    await click(next());
    expect(patches()).toEqual([
      { rulesetConfig: { matchFormat: { teamDuels: null } }, wizardStep: 3 },
    ]);
  });

  it('picked beside a best-of of 3: one round set in every phase, best-of hidden, both sent', async () => {
    await openStep('team', { bestOf: { pool: 3, bracket: 1, finals: 1 } });
    await click(card('Series of duels')!);

    expect(text()).not.toContain('cannot be used with best-of rounds');
    expect(bestOfShown()).toEqual([]);
    await click(next());
    expect(patches()).toEqual([
      {
        rulesetConfig: { matchFormat: { bestOf: { pool: 1 }, teamDuels: DUELS_4 } },
        wizardStep: 3,
      },
    ]);
  });

  it('picked beside a swap rule: the rule goes, the series comes, both sent', async () => {
    await openStep('team', { teamSwap: SECONDS });
    await click(card('Series of duels')!);
    await click(next());
    expect(patches()).toEqual([
      { rulesetConfig: { matchFormat: { teamSwap: null, teamDuels: DUELS_4 } }, wizardStep: 3 },
    ]);
  });

  it('stored beside a best-of of 3: the refusal, the best-of left shown as set, Next held', async () => {
    await openStep('team', { teamDuels: DUELS_4, bestOf: { pool: 3, bracket: 1, finals: 1 } });

    expect(text()).toContain(
      'A series of duels cannot be used with best-of rounds. Set best-of to 1 in every phase, or pick Relay as the team bout.',
    );
    expect(bestOfShown()).toEqual(BEST_OF);
    expect(next().disabled).toBe(true);
    await click(next());
    expect(patches()).toEqual([]);
  });

  it('stored beside a swap rule: the rule shown with its own refusal, Next held', async () => {
    await openStep('team', { teamDuels: DUELS_4, teamSwap: SECONDS });

    expect(text()).toContain(
      'A swap rule cannot be used with a series of duels. Choose no swap rule, or pick Relay or Survivor as the team bout.',
    );
    expect(next().disabled).toBe(true);
  });

  it('is worded in French', async () => {
    await openStep('team', { teamDuels: DUELS_4 }, { locale: 'fr' });
    expect(text()).toContain('Série de duels');
    expect(text()).toContain('Duels en poules');
    expect(text()).toContain('Disputer tous les duels');
    expect(text()).toContain('Arrêter une fois décidé');
    expect(text()).toContain("4 duels : prévoyez environ 4 fois la durée d'un match.");
    expect(text()).toContain('Les duels ne sont pas envoyés à HEMA Ratings.');
  });
});

describe('the series of duels on the settings tab', () => {
  const TEAM_ROW = { entrant_kind: 'team', team_default_size: 4 };
  const reads = { [TEAMS]: [team('team-1', 'Lyon Blades', 4)] };
  const save = () =>
    [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Save changes')!;

  it('hides the best-of beside duels and saves a change of one phase alone', async () => {
    const matchFormat = normalizeMatchFormatConfig({ teamDuels: DUELS_4 });
    const opened = await openTab('match-rules', {
      row: TEAM_ROW,
      effectiveRules: { matchFormat },
      reads,
    });
    page = opened.page;
    expect(bestOfShown()).toEqual([]);

    await act(async () => {
      const finals = [...phase('Duels in the finals').querySelectorAll('input')][0]!;
      finals.click();
    });
    await click(save());

    expect(JSON.parse(JSON.stringify(opened.saved))).toEqual([
      { rulesetConfig: { matchFormat: { teamDuels: { finals: { fightAll: true } } } } },
    ]);
  });

  // A stale tab (B11b review, minor 3): another tab turned duels off; this one still shows them
  // and sends the bracket's change alone. The server answers the stale read (409); the tab says it
  // in its own words, never the server's English.
  it('words the stale read of a phase saved onto a series turned off elsewhere', async () => {
    const matchFormat = normalizeMatchFormatConfig({ teamDuels: DUELS_4 });
    const opened = await openTab('match-rules', {
      row: TEAM_ROW,
      effectiveRules: { matchFormat },
      reads,
    });
    page = opened.page;
    const read = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    const stale = {
      ok: false,
      kind: 'http',
      status: 409,
      detail: 'An English sentence.',
      validationErrors: null,
      code: 'rules_changed_since_read',
      details: null,
    } as Awaited<ReturnType<typeof ApiClient.apiRequest>>;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PATCH' ? stale : read(base, path, init),
    );
    await choose(countOf('Duels in the bracket'), '5');
    await click(save());

    expect(text()).toContain(
      'The rules of this tournament changed since this page read them. Reload the page and check them again.',
    );
    expect(text()).not.toContain('An English sentence.');
  });

  it('holds the save of duels stored beside a best-of of 3, with the refusal', async () => {
    const matchFormat = normalizeMatchFormatConfig({
      teamDuels: DUELS_4,
      bestOf: { pool: 3, bracket: 1, finals: 1 },
    });
    const opened = await openTab('match-rules', {
      row: TEAM_ROW,
      effectiveRules: { matchFormat },
      reads,
    });
    page = opened.page;

    expect(text()).toContain('A series of duels cannot be used with best-of rounds.');
    expect(save().disabled).toBe(true);
  });
});
