import type { ReactNode } from 'react';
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
vi.mock('@/components/WhatGoes', () => ({
  WhatGoes: (of: { tournamentId: string; phaseId?: string | null }) =>
    `numbers of ${of.tournamentId} ${of.phaseId}`,
}));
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
  DRAWN_AT,
  round2,
  failed,
  serve,
  sent,
  reads,
  text,
  said,
  button,
  press,
  container,
  openPage,
} from './page.pool-rounds.fixtures';

describe('the Pools page of a Tournament of one pool round', () => {
  it('shows no switch and reads no pool round', async () => {
    serve({ rounds: 1 });
    await openPage();
    expect(text()).not.toContain('Round 2');
    expect(reads('/api/v1/tournaments/t1/pool-rounds')).toBe(0);
  });
});

describe('a team Tournament of two pool rounds (ruling 1427)', () => {
  it('has the round switch, as an individual one', async () => {
    serve({ kind: 'team' });
    await openPage();
    expect(button('Round 1').getAttribute('aria-current')).toBe('page');
    expect(button('Round 2')).toBeTruthy();
  });

  it('round 2: teams going on, no club box, and a draw at random keeps no club apart', async () => {
    serve({ kind: 'team' });
    await openPage('round=2');
    expect(text()).toContain('Teams going on: 2 · Pools: 1');
    expect(text()).toContain('Keep apart teams that already met');
    expect(text()).not.toContain('Keep clubs apart');
    const random = [...document.body.querySelectorAll('label')].find(
      (l) => l.textContent === 'At random',
    )!;
    await press(random.querySelector('input')!);
    await press(button('Draw round 2'));
    expect(sent()).toEqual([
      [
        'POST',
        '/api/v1/tournaments/t1/pool-rounds/2/draw',
        { how: 'random', keepMetApart: true, keepClubsApart: false },
      ],
    ]);
  });
});

describe('an individual Tournament draws at random (ruling 1429)', () => {
  it('offers three ways and both boxes; at random is sent as such', async () => {
    serve();
    await openPage('round=2');
    expect(text()).toContain('Fighters going on: 2 · Pools: 1');
    expect(text()).toContain('Keep clubs apart');
    const random = [...document.body.querySelectorAll('label')].find(
      (l) => l.textContent === 'At random',
    )!;
    await press(random.querySelector('input')!);
    await press(button('Draw round 2'));
    expect(sent()[0]?.[2]).toEqual({ how: 'random', keepMetApart: true, keepClubsApart: true });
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

// The draw landed and its answer was lost (ruling 1089): she read "failed" over the round of before.
describe('a draw that failed', () => {
  const DRAW = 'POST /api/v1/tournaments/t1/pool-rounds/2/draw';
  const FAULT = { ...failed('INTERNAL'), status: 500 };
  const LANDED = round2({ state: 'drawn', repeatedBouts: 1 });

  it('a first draw: "failed" is said, and the round is shown drawn under it', async () => {
    serve({ round2After: LANDED, writes: { [DRAW]: [FAULT] } });
    await openPage('round=2');

    await press(button('Draw round 2'));

    expect(said()).not.toBe('');
    expect(said()).not.toContain('is drawn');
    expect(button('Draw round 2 again')).toBeTruthy();
    expect(text()).toContain('Bouts between Fighters who already met: 1.');
  });

  it('a new draw: the round and its Pools are read again', async () => {
    serve({
      round2: round2({ state: 'drawn', repeatedBouts: 0 }),
      round2After: LANDED,
      writes: { [DRAW]: [FAULT] },
    });
    await openPage('round=2');
    expect(text()).not.toContain('Bouts between Fighters who already met: 1.');
    const pools = reads('/api/v1/tournaments/t1/pools');

    await press(button('Draw round 2 again'));

    expect(said()).not.toBe('');
    expect(text()).toContain('Bouts between Fighters who already met: 1.');
    expect(reads('/api/v1/tournaments/t1/pools')).toBeGreaterThan(pools);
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
