import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { openEventPage, refused, type, type OpenedPage } from '../../../archived-page.fixtures';
import {
  EFFECTIVE_RULES,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
} from '../../[tournamentId]/settings/page.fixtures';
import { control } from '../../[tournamentId]/settings/page.rules.fixtures';
import { Step3MatchRules } from './Step3MatchRules';

/**
 * Step 3's swap rule (slice 3a, calls 3, 6 and 8; ruling 1288): the same fields as the settings
 * tab (`TeamSwapFields`), on a team Tournament only. Next sends a rule chosen from none whole, and
 * waits while the scoring refuses the rule. The server's 400 for it is said in the reader's
 * language, never in the server's English (hard rule 6).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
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
const POINTS_5 = { who: 'together', count: 'points', every: 5 } as const;
const SERVER_ENGLISH = 'A swap rule that counts points cannot be used with venues scoring.';
const SWAP_400 = refused({
  ok: false,
  kind: 'http',
  status: 400,
  detail: SERVER_ENGLISH,
  validationErrors: null,
  code: 'swap_points_with_venues',
  details: null,
});

/** Step 3 of a Tournament of `kind` holding `format`; its PATCH answers `answer`. */
async function openStep(
  kind: 'team' | 'individual',
  format: Record<string, unknown> = {},
  options: { answer?: unknown; locale?: 'en' | 'fr' } = {},
) {
  const row = {
    ...TOURNAMENT_ROW,
    entrant_kind: kind,
    effectiveRules: { ...EFFECTIVE_RULES, matchFormat: normalizeMatchFormatConfig(format) },
  };
  page = await openEventPage(
    <Step3MatchRules
      tournamentId="t-1"
      onFinish={async () => {}}
      onBack={() => {}}
      readOnly={false}
    />,
    { ...TOURNAMENT_READS, [TOURNAMENT]: row },
    { [`PATCH ${TOURNAMENT}`]: options.answer ?? row },
    { locale: options.locale },
  );
}

async function set(text: string, value: string) {
  await act(async () => type(control(text), value));
}
/** Next: the step's last button. */
const next = () => [...document.querySelectorAll('button')].at(-1)!;
async function pressNext() {
  await act(async () => next().click());
  await page.settle();
}
/** The bodies of the step's PATCHes, as they go on the wire. */
const patches = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PATCH')
    .map(([, , init]) => JSON.parse(JSON.stringify(init?.body)) as Record<string, unknown>);
const hasBox = () =>
  [...document.querySelectorAll('label')].some((l) => l.textContent === 'Who swaps');
const text = () => document.body.textContent ?? '';

describe("the wizard's swap rule", () => {
  it('is not shown on an individual Tournament, and Next sends no rule', async () => {
    await openStep('individual', { teamSwap: POINTS_5 });
    expect(hasBox()).toBe(false);

    await pressNext();

    expect(patches()).toEqual([{ wizardStep: 3 }]);
  });

  it('a rule chosen from none is sent whole with the step', async () => {
    await openStep('team');

    await set('Who swaps', 'together');
    await pressNext();

    expect(patches()).toEqual([
      {
        rulesetConfig: {
          matchFormat: { teamSwap: { who: 'together', count: 'seconds', every: 30 } },
        },
        wizardStep: 3,
      },
    ]);
  });

  it('venues picked over a points rule: the reason, and Next sends nothing', async () => {
    await openStep('team', { teamSwap: POINTS_5 });

    await set('Score by', 'venues');
    await pressNext();

    expect(text()).toContain('cannot be played on a bout scored in venues');
    expect(next().disabled).toBe(true);
    expect(patches()).toEqual([]);
  });

  it('"Every" outside its count’s bounds, or not whole: Next sends nothing', async () => {
    await openStep('team', { teamSwap: POINTS_5 });

    await set('Every', '101');
    await pressNext();
    await set('Every', '2.5');
    await pressNext();

    expect(next().disabled).toBe(true);
    expect(patches()).toEqual([]);
  });
});

describe('the server’s refusal of a points rule on venues (400 swap_points_with_venues)', () => {
  it.each([
    ['en', 'A swap every N points cannot be played on a bout scored in venues.'],
    ['fr', "Un changement tous les N points ne peut pas s'appliquer à un assaut compté en venues."],
  ] as const)('is said in %s, never in the server’s English', async (locale, words) => {
    await openStep('team', { teamSwap: POINTS_5 }, { answer: SWAP_400, locale });

    await set(locale === 'en' ? 'Every' : 'Intervalle', '6');
    await pressNext();

    expect(patches()).toHaveLength(1);
    expect(text()).toContain(words);
    expect(text()).not.toContain(SERVER_ENGLISH);
  });
});
