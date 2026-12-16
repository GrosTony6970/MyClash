import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { PoolRoundState } from '@myclash/types/tournament-format';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';

/**
 * The Pools page of a Tournament of two pool rounds (S2 part 2, Task 16; spec "Pools page"). Round 1
 * holds Ada, Ben, Cleo and Dan in Pool 1; two go on. Round 2 is Pool 2, on Piste 1 at 13:30 in
 * Paris. The round is in the address (`?round=2`), the tab in the hash.
 */
const ADDRESS = vi.hoisted(() => ({ query: '', replaced: [] as string[] }));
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

const DRAWN_AT = '2026-12-19T12:00:00.123456+00:00';
const TWO = { poolRounds: 2, cuts: [{ goOn: 2, by: 'overall' }], ranking: 'last-round' };
const seat = (name: string, extra: object = {}) => ({
  sideId: `side-${name}`,
  kind: 'individual',
  registrationId: `side-${name}`,
  name,
  personName: null,
  clubLabel: null,
  colour: null,
  logoUrl: null,
  hemaWeightedRating: null,
  seed: 1,
  ...extra,
});
const round2 = (over: Partial<PoolRoundState>): PoolRoundState => ({
  round: 2,
  state: 'prepared',
  fighters: 2,
  pools: 1,
  boutsLeftBefore: 0,
  ties: [],
  agrees: null,
  repeatedBouts: null,
  boutsWithoutTime: [],
  started: false,
  tiers: null,
  poolLines: [
    { name: 'Pool 2', tier: null, seats: 2, piste: 'Piste 1', startsAt: '2026-12-19T12:30:00Z' },
  ],
  ...over,
});
const ROUND1 = { ...round2({}), round: 1, state: 'drawn' as const, boutsLeftBefore: null };
const failed = (code: string, details: object | null = null) => ({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'An English sentence.',
  code,
  details,
  validationErrors: null,
});

interface World {
  rounds?: number;
  round2?: PoolRoundState;
  /** The writes' answers, by "METHOD path". */
  writes?: Record<string, unknown[]>;
  reserve?: unknown;
}

function serve(w: World = {}) {
  const drawn = w.round2?.state === 'drawn';
  const format = (w.rounds ?? 2) === 2 ? TWO : null;
  vi.mocked(apiRequest).mockImplementation(async (_base, path, init) => {
    if (init?.method && init.method !== 'GET') {
      const key = `${init.method} ${path}`;
      return (w.writes?.[key]?.shift() ?? { ok: true, data: {} }) as never;
    }
    const answers: Record<string, unknown> = {
      '/api/v1/events/ev1/tournaments': [
        { id: 't1', name: 'Longsword', entrant_kind: 'individual', format_json: format },
      ],
      '/api/v1/tournaments/t1/pools': {
        rounds: [
          { round: 1, phaseId: 'ph1', drawnAt: null },
          { round: 2, phaseId: 'ph2', drawnAt: drawn ? DRAWN_AT : null },
        ],
        pools: [
          {
            id: 'p1',
            name: 'Pool 1',
            round: 1,
            members: ['Ada', 'Ben', 'Cleo', 'Dan'].map((n) => seat(n)),
          },
          { id: 'p2', name: 'Pool 2', round: 2, members: drawn ? [seat('Ada'), seat('Ben')] : [] },
        ],
      },
      '/api/v1/tournaments/t1/unassigned-fighters': [],
      '/api/v1/tournaments/t1/unassigned-fighters?round=2': [
        seat('Cleo', { wentOn: false }),
        seat('Dan', { wentOn: false }),
      ],
      '/api/v1/tournaments/t1/pool-rounds': [ROUND1, w.round2 ?? round2({})],
      '/api/v1/tournaments/t1/conflict-check': { conflicts: [] },
      '/api/v1/pools/p2/members/side-Ada/reserve': w.reserve,
    };
    if (!(path in answers)) throw new Error(`unexpected request ${path}`);
    return { ok: true, data: answers[path] } as never;
  });
}

const calls = () => vi.mocked(apiRequest).mock.calls;
const sent = () =>
  calls()
    .filter(([, , init]) => init?.method && init.method !== 'GET')
    .map(([, path, init]) => [init!.method, path, init!.body]);
const reads = (path: string) => calls().filter(([, p, init]) => p === path && !init?.method).length;
const text = () => document.body.textContent ?? '';
const said = () =>
  [...document.body.querySelectorAll('[role="status"], [role="alert"]')]
    .map((node) => node.textContent)
    .join(' ');
const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === label)!;

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
async function press(element: Element) {
  await act(async () => (element as HTMLElement).click());
  await settle();
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  ADDRESS.query = '';
  ADDRESS.replaced = [];
  window.location.hash = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(query = '', locale: 'en' | 'fr' = 'en') {
  ADDRESS.query = query;
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <PoolsPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

describe('the Pools page of a Tournament of one pool round', () => {
  it('shows no switch and reads no pool round', async () => {
    serve({ rounds: 1 });
    await openPage();
    expect(text()).not.toContain('Round 2');
    expect(reads('/api/v1/tournaments/t1/pool-rounds')).toBe(0);
  });
});

describe('a Tournament of two pool rounds', () => {
  it('round 1: the switch, and a click puts round 2 in the address', async () => {
    serve();
    await openPage();
    expect(button('Round 1').getAttribute('aria-current')).toBe('page');
    await press(button('Round 2'));
    expect(ADDRESS.replaced.at(-1)).toContain('round=2');
  });

  it('round 1: "Delete all" names round 1, not the last round the API deletes by default', async () => {
    serve();
    await openPage();
    await press(button('Delete all pools'));
    const confirm = [...document.body.querySelectorAll('[role="dialog"] button')].at(-1)!;
    await press(confirm);
    expect(sent()).toEqual([['DELETE', '/api/v1/tournaments/t1/pools?round=1', undefined]]);
  });

  it('round 2 prepared, round 1 not over: its Pools to be decided, and the draw closed with why', async () => {
    serve({ round2: round2({ boutsLeftBefore: 3 }) });
    await openPage('round=2');
    expect(text()).toContain('Pool 2Piste 113:30To be decided ×2');
    expect(text()).toContain('Waiting for round 1: 3 bouts left.');
    expect(button('Draw round 2').disabled).toBe(true);
    expect(text()).toContain('Round 1 is not over: the draw waits for its last bout.');
  });

  it('a tie at the cut: the draw waits for the pick, which goes with it', async () => {
    const tie = {
      poolId: 'p1',
      places: 1,
      entrantIds: ['side-Ben', 'side-Cleo'],
      into: 'upper' as const,
      part: 0,
    };
    serve({ round2: round2({ ties: [tie] }) });
    await openPage('round=2');
    expect(text()).toContain('Pool 1, level for the last places: pick 1');
    expect(button('Draw round 2').disabled).toBe(true);
    const ben = [...document.body.querySelectorAll('label')].find((l) => l.textContent === 'Ben')!;
    await press(ben.querySelector('input')!);
    await press(button('Draw round 2'));
    expect(sent()).toEqual([
      [
        'POST',
        '/api/v1/tournaments/t1/pool-rounds/2/draw',
        { how: 'balanced', keepMetApart: true, keepClubsApart: true, tiePicks: [['side-Ben']] },
      ],
    ]);
  });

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

  it('drawn by another meanwhile: says so, and reads the round again', async () => {
    const DRAW = 'POST /api/v1/tournaments/t1/pool-rounds/2/draw';
    serve({ writes: { [DRAW]: [failed('round_already_drawn')] } });
    await openPage('round=2');
    const before = reads('/api/v1/tournaments/t1/pool-rounds');
    await press(button('Draw round 2'));
    expect(said()).toContain('Round 2 was drawn meanwhile. The page shows it now.');
    expect(reads('/api/v1/tournaments/t1/pool-rounds')).toBeGreaterThan(before);
  });
});

describe('round 2 drawn', () => {
  const DRAWN = round2({ state: 'drawn', repeatedBouts: 1 });
  const DRAW = 'POST /api/v1/tournaments/t1/pool-rounds/2/draw';

  it('a new draw sends the drawn_at read, as it came; fought bouts ask first, cards and forfeits named', async () => {
    const fought = failed('scored_bouts_would_be_discarded', { scoredMatches: 2 });
    serve({ round2: DRAWN, writes: { [DRAW]: [fought] } });
    await openPage('round=2');
    expect(text()).toContain('Bouts between Fighters who already met: 1.');
    await press(button('Draw round 2 again'));
    expect(text()).toContain('2 bouts of these pools have already been fought.');
    expect(text()).toContain('Their cards and forfeits go with them');
    await press(button('Yes, regenerate'));
    expect(sent().map(([, , body]) => (body as { again: unknown }).again)).toEqual([
      { drawnAt: DRAWN_AT },
      { drawnAt: DRAWN_AT, discardScoredResults: 2 },
    ]);
  });

  it('the list of those with no seat says who did not go on', async () => {
    serve({ round2: DRAWN });
    await openPage('round=2');
    expect(text()).toContain('Cleodid not go on');
  });

  it('"Replace" names the reserve before the click that replaces', async () => {
    const reserve = { reserve: { entrantId: 'side-Cleo', name: 'Cleo', place: 3 }, why: 'ok' };
    serve({ round2: DRAWN, reserve });
    await openPage('round=2');
    const ada = [...container.querySelectorAll('[draggable]')].find((c) =>
      c.textContent?.includes('Ada'),
    )!;
    await press([...ada.querySelectorAll('button')].find((b) => b.textContent === 'Replace')!);
    expect(text()).toContain('Cleo (place 3) takes the seat and the bouts of Ada');
    expect(sent()).toEqual([]);
    const confirm = [...document.body.querySelectorAll('[role="dialog"] button')].find(
      (b) => b.textContent === 'Replace',
    )!;
    await press(confirm);
    expect(sent()).toEqual([
      ['POST', '/api/v1/pools/p2/members/side-Ada/replace', { reserveId: 'side-Cleo' }],
    ]);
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

  it('"Replace" on a seat whose bout started says why, and sends nothing', async () => {
    serve({ round2: DRAWN, reserve: { reserve: null, why: 'started' } });
    await openPage('round=2');
    const ada = [...container.querySelectorAll('[draggable]')].find((c) =>
      c.textContent?.includes('Ada'),
    )!;
    await press([...ada.querySelectorAll('button')].find((b) => b.textContent === 'Replace')!);
    expect(said()).toContain('A bout of Ada has started: the seat can no longer change.');
    expect(sent()).toEqual([]);
  });

  it('in French', async () => {
    serve({ round2: round2({ boutsLeftBefore: 1 }) });
    await openPage('round=2', 'fr');
    expect(text()).toContain('Tirer le tour 2');
    expect(text()).toContain('À définir ×2');
    expect(text()).toContain('En attente du tour 1 : 1 assaut restant.');
  });
});
