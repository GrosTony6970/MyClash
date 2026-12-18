import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';

/**
 * The Pools page of a team Tournament of two pool rounds speaks of teams (slice 6 part 2, ruling
 * 1427): the tie line, the repeated bouts, "Replace" and the refusals that name a Fighter to an
 * individual Tournament. Round 1 holds Ada, Ben, Cleo and Dan in Pool 1 (here, teams); two go on.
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
  text,
  said,
  button,
  press,
  container,
  openPage,
} from './page.pool-rounds.fixtures';

const DRAWN = round2({ state: 'drawn', repeatedBouts: 1 });
const TIE = {
  poolId: 'p1',
  places: 1,
  entrantIds: ['side-Ben', 'side-Cleo'],
  into: 'upper' as const,
  part: 0,
};

/** "Replace" on Ada's seat of round 2. */
async function replaceAda() {
  const ada = [...container.querySelectorAll('[draggable]')].find((c) =>
    c.textContent?.includes('Ada'),
  )!;
  await press([...ada.querySelectorAll('button')].find((b) => b.textContent === 'Replace')!);
}

describe('a team round speaks of teams', () => {
  it('the tie line waits for a pick among teams', async () => {
    serve({ kind: 'team', round2: round2({ ties: [TIE] }) });
    await openPage('round=2');
    expect(text()).toContain('Teams are level for the last places: pick which goes on first.');
    expect(text()).not.toContain('Fighters are level');
  });

  it('the repeated bouts are between teams', async () => {
    serve({ kind: 'team', round2: DRAWN });
    await openPage('round=2');
    expect(text()).toContain('Bouts between teams that already met: 1.');
  });

  it('"Replace" on a seat with a forfeit by hand: take the team out on the Teams page', async () => {
    serve({ kind: 'team', round2: DRAWN, reserve: { reserve: null, why: 'forfeit_recorded' } });
    await openPage('round=2');
    await replaceAda();
    expect(said()).toContain('then take the team out on the Teams page.');
  });

  it('a Replace refused because a bout started names the team', async () => {
    const reserve = { reserve: { entrantId: 'side-Cleo', name: 'Cleo', place: 3 }, why: 'ok' };
    const REPLACE = 'POST /api/v1/pools/p2/members/side-Ada/replace';
    serve({
      kind: 'team',
      round2: DRAWN,
      reserve,
      writes: { [REPLACE]: [failed('seat_started')] },
    });
    await openPage('round=2');
    await replaceAda();
    const confirm = [...document.body.querySelectorAll('[role="dialog"] button')].find(
      (b) => b.textContent === 'Replace',
    )!;
    await press(confirm);
    expect(said()).toContain('A bout of this team has started: the seat can no longer change.');
  });

  it('a draw refused at a tie names teams', async () => {
    const DRAW = 'POST /api/v1/tournaments/t1/pool-rounds/2/draw';
    serve({ kind: 'team', writes: { [DRAW]: [failed('tie_at_cut')] } });
    await openPage('round=2');
    await press(button('Draw round 2'));
    expect(said()).toContain('Teams are level for the last places: pick which goes on first.');
  });
});

describe('an individual round still speaks of Fighters', () => {
  it('the repeated bouts, and a draw refused at a tie', async () => {
    const DRAW = 'POST /api/v1/tournaments/t1/pool-rounds/2/draw';
    serve({ round2: DRAWN, writes: { [DRAW]: [failed('tie_at_cut')] } });
    await openPage('round=2');
    expect(text()).toContain('Bouts between Fighters who already met: 1.');
    await press(button('Draw round 2 again'));
    expect(said()).toContain('Fighters are level for the last places: pick who goes on first.');
  });
});
