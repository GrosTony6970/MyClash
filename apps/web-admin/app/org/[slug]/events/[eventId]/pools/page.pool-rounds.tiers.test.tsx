import { act, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';

/**
 * The Pools page of a Tournament of two pool rounds (S2 part 2, Task 16; spec "Pools page"). Round 1
 * holds Ada, Ben, Cleo and Dan in Pool 1; two go on. Round 2 is Pool 2, on Piste 1 at 13:30 in
 * Paris. The round is in the address (`?round=2`), the tab in the hash.
 */
const ADDRESS = await vi.hoisted(async () => (await import('./page.pool-rounds.address')).ADDRESS);
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({
    replace: (href: string) => ADDRESS.replaced.push(href),
    push: () => undefined,
  }),
  useSearchParams: () => new URLSearchParams(ADDRESS.query),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({
    events: [{ id: 'ev1', status: 'running', timezone: 'Europe/Paris' }],
  }),
}));
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

import {
  round2,
  failed,
  serve,
  sent,
  text,
  button,
  press,
  container,
  openPage,
} from './page.pool-rounds.fixtures';

describe('a Tournament of two pool rounds, with levels (S2 part 3)', () => {
  // S2 part 3, Task 8: a corrected result moved Cleo Upper and Ben Lower after the draw.
  it.each([
    [
      'en',
      'Should go on: Cleo (Upper), Ben (Lower)',
      'Should not go on: Ben (Upper), Cleo (Lower)',
    ],
    [
      'fr',
      'Devraient passer : Cleo (niveau supérieur), Ben (niveau inférieur)',
      'Ne devraient pas passer : Ben (niveau supérieur), Cleo (niveau inférieur)',
    ],
  ] as const)(
    'a drawn round that no longer agrees names each level (%s)',
    async (locale, inn, out) => {
      const agrees = {
        agrees: false as const,
        shouldBeIn: [
          { entrantId: 'side-Cleo', tier: 'upper' as const },
          { entrantId: 'side-Ben', tier: 'lower' as const },
        ],
        shouldNotBeIn: [
          { entrantId: 'side-Ben', tier: 'upper' as const },
          { entrantId: 'side-Cleo', tier: 'lower' as const },
        ],
      };
      serve({ round2: round2({ state: 'drawn', agrees }) });
      await openPage('round=2', locale);
      expect(text()).toContain(inn);
      expect(text()).toContain(out);
    },
  );
});

describe('round 2 drawn, with levels', () => {
  const DRAWN = round2({ state: 'drawn', repeatedBouts: 1 });

  // The closing look found the drawn Pool's card naming no level.
  it.each([
    ['en', 'Lower level'],
    ['fr', 'Niveau inférieur'],
  ] as const)("a drawn Pool's card names its level (%s)", async (locale, level) => {
    serve({ round2: DRAWN, p2Tier: 'lower' });
    await openPage('round=2', locale);
    const card = button('Pool 2').parentElement!;
    expect(card.textContent).toContain(level);
  });

  // S2 part 3, decision 59: Ada's Upper seat; Cleo moves up from Pool 6, Eve takes her seat.
  it.each([
    ['en', 'Cleo moves up from Pool 6 into the seat and the bouts of Ada. Eve (place 7) takes'],
    ['fr', 'Cleo monte de Pool 6 et prend la place et les assauts de Ada. Eve (place 7) prend'],
  ] as const)('"Replace" names a move-up, and sends who moves up (%s)', async (locale, words) => {
    const reserve = {
      reserve: { entrantId: 'side-Eve', name: 'Eve', place: 7 },
      moveUp: { entrantId: 'side-Cleo', name: 'Cleo', poolName: 'Pool 6' },
      why: 'ok',
    };
    serve({ round2: DRAWN, reserve });
    await openPage('round=2', locale);
    const ada = [...container.querySelectorAll('[draggable]')].find((c) =>
      c.textContent?.includes('Ada'),
    )!;
    const label = locale === 'en' ? 'Replace' : 'Remplacer';
    await press([...ada.querySelectorAll('button')].find((b) => b.textContent === label)!);
    expect(text()).toContain(words);
    const confirm = [...document.body.querySelectorAll('[role="dialog"] button')].find(
      (b) => b.textContent === label,
    )!;
    await press(confirm);
    expect(sent()).toEqual([
      [
        'POST',
        '/api/v1/pools/p2/members/side-Ada/replace',
        { reserveId: 'side-Eve', upId: 'side-Cleo' },
      ],
    ]);
  });
});

/**
 * S2 part 3, Task 13: round 2 has levels, 2 Upper and 2 Lower. Marie prepares each level's Pools,
 * sees them under their level, and picks the tie of each line, one after the other.
 */
describe('a round with levels', () => {
  const TIERS = { upper: 2, lower: 2 };
  const field = (label: string) =>
    [...document.body.querySelectorAll('label')]
      .find((l) => l.textContent?.startsWith(label))!
      .querySelector('input')!;
  const setField = (label: string, value: string) =>
    act(async () => {
      const input = field(label);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

  it("prepare sends the Lower Pools' size beside the Upper Pools'", async () => {
    serve({ round2: round2({ state: 'missing', pools: 0, poolLines: [], tiers: TIERS }) });
    await openPage('round=2');
    await setField('Number of Pools', '1');
    await setField('Lower Pools: number of Pools', '1');
    await press(button('Prepare round 2'));
    expect(sent()).toEqual([
      [
        'POST',
        '/api/v1/tournaments/t1/pool-rounds/2/prepare',
        { poolCount: 1, lower: { poolCount: 1 } },
      ],
    ]);
  });

  // Ruling 68: a Pool size is 3 to 12; one outside is said in her words, and nothing is sent.
  it.each([
    ['en', 'A Pool size is 3 to 12.'],
    ['fr', "La taille d'une poule va de 3 à 12."],
  ] as const)('a Lower Pool size of 20 is said, and not sent (%s)', async (locale, rule) => {
    serve({ round2: round2({ state: 'missing', pools: 0, poolLines: [], tiers: TIERS }) });
    await openPage('round=2', locale);
    const lowerSize =
      locale === 'en' ? 'or a Lower Pool size' : 'ou une taille de poule de niveau inférieur';
    await setField(lowerSize, '20');
    await press(button(locale === 'en' ? 'Prepare round 2' : 'Préparer le tour 2'));
    expect(text()).toContain(rule);
    expect(sent()).toEqual([]);
  });

  it('prepared Pools are listed under their level', async () => {
    const line = (name: string, tier: 'upper' | 'lower') => ({
      name,
      tier,
      seats: 2,
      piste: null,
      startsAt: null,
    });
    serve({
      round2: round2({
        tiers: TIERS,
        poolLines: [line('Pool 2', 'upper'), line('Pool 3', 'lower')],
      }),
    });
    await openPage('round=2');
    expect(text()).toMatch(/Upper levelPool 2.*Lower levelPool 3/);
  });

  it("the Upper tie, then the Lower tie from the draw's answer, both picks sent", async () => {
    const tie = (ids: string[], into: 'upper' | 'lower', part: number) => ({
      poolId: null,
      places: 1,
      entrantIds: ids,
      into,
      part,
    });
    const DRAW = 'POST /api/v1/tournaments/t1/pool-rounds/2/draw';
    serve({
      round2: round2({ tiers: TIERS, ties: [tie(['side-Ben', 'side-Cleo'], 'upper', 0)] }),
      writes: {
        [DRAW]: [
          failed('tie_at_cut', { ties: [tie(['side-Cleo', 'side-Dan'], 'lower', 1)] }),
          { ok: true, data: {} },
        ],
      },
    });
    await openPage('round=2');
    expect(text()).toContain('For the Upper Pools');
    const tick = (name: string) =>
      press(
        [...document.body.querySelectorAll('label')]
          .find((l) => l.textContent === name)!
          .querySelector('input')!,
      );
    await tick('Ben');
    await press(button('Draw round 2'));
    expect(text()).toContain('For the Lower Pools');
    await tick('Dan');
    await press(button('Draw round 2'));
    const picks = sent().map(([, , body]) => (body as { tiePicks?: unknown }).tiePicks);
    expect(picks).toEqual([[['side-Ben']], [['side-Ben'], ['side-Dan']]]);
  });
});
