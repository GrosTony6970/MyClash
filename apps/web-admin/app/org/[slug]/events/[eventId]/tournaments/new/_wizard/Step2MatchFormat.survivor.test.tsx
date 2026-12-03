import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { openEventPage, type, type OpenedPage } from '../../../archived-page.fixtures';
import {
  EFFECTIVE_RULES,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
} from '../../[tournamentId]/settings/page.fixtures';
import { control } from '../../[tournamentId]/settings/page.rules.fixtures';
import { Step2MatchFormat } from './Step2MatchFormat';

/**
 * Step 2 and survivor (slice 3b, S4; rulings 1231, 1286): "Each team on its own" counts points
 * only, and hides the point cap on a team Tournament while the rest of the format plays it. A
 * best-of above 1 shows the reason in the reader's language and Next sends nothing. An individual
 * Tournament made from a club's survivor rule shows its cap and is never refused (call 8).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=2'),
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
const SURVIVOR = { count: 'points', every: 5, who: 'own' } as const;

/** Step 2 of a Tournament of `kind` holding `format`. */
async function openStep(
  kind: 'team' | 'individual',
  format: Record<string, unknown> = {},
  locale: 'en' | 'fr' = 'en',
) {
  const row = {
    ...TOURNAMENT_ROW,
    entrant_kind: kind,
    effectiveRules: { ...EFFECTIVE_RULES, matchFormat: normalizeMatchFormatConfig(format) },
  };
  page = await openEventPage(
    <Step2MatchFormat tournamentId="t-1" onNext={() => {}} onBack={() => {}} readOnly={false} />,
    { ...TOURNAMENT_READS, [TOURNAMENT]: row },
    { [`PATCH ${TOURNAMENT}`]: row },
    { locale },
  );
}

async function set(text: string, value: string) {
  await act(async () => type(control(text), value));
}
const next = () => [...document.querySelectorAll('button')].at(-1)!;
async function pressNext() {
  await act(async () => next().click());
  await page.settle();
}
const patches = () =>
  vi
    .mocked(ApiClient.apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PATCH')
    .map(([, , init]) => JSON.parse(JSON.stringify(init?.body)) as Record<string, unknown>);
const hasCap = (words = 'Point cap') =>
  [...document.querySelectorAll('label')].some((l) => l.textContent?.startsWith(words));
const text = () => document.body.textContent ?? '';

describe('survivor on a team Tournament', () => {
  it('is offered with points only, hides the cap, and is sent whole', async () => {
    await openStep('team');
    expect(hasCap()).toBe(true);

    await set('Who swaps', 'own');
    expect([...(control('Counted in') as HTMLSelectElement).options].map((o) => o.value)).toEqual([
      'points',
    ]);
    expect(hasCap()).toBe(false);
    await pressNext();

    expect(patches()).toEqual([
      { rulesetConfig: { matchFormat: { teamSwap: SURVIVOR } }, wizardStep: 2 },
    ]);
  });

  it.each([
    ['en', 'Finals best-of', 'Point cap', 'plays one round per bout'],
    ['fr', 'Manches finales', 'Plafond de points', 'se joue en une manche par assaut'],
  ] as const)(
    'best-of 3 picked (%s): the reason, the cap back, and Next sends nothing',
    async (locale, finals, cap, words) => {
      await openStep('team', { teamSwap: SURVIVOR }, locale);
      expect(hasCap(cap)).toBe(false);

      await set(finals, '3');
      await pressNext();

      expect(text()).toContain(words);
      expect(hasCap(cap)).toBe(true);
      expect(next().disabled).toBe(true);
      expect(patches()).toEqual([]);
    },
  );
});

describe("an individual Tournament holding a club's survivor rule (call 8)", () => {
  it('shows its cap, and sends best-of 3 in the finals', async () => {
    await openStep('individual', { teamSwap: SURVIVOR });
    expect(hasCap()).toBe(true);

    await set('Finals best-of', '3');
    await pressNext();

    expect(patches()).toEqual([
      { rulesetConfig: { matchFormat: { bestOf: { finals: 3 } } }, wizardStep: 2 },
    ]);
  });
});
