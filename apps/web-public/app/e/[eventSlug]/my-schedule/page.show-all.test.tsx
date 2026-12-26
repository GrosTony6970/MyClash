// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import type { ScheduleMatch } from '../../../../src/components/me/types';
import { useMySchedule } from '../../../../src/components/me/use-my-schedule';
import MySchedulePage from './page';

/**
 * Anna is in Pool A of the Longsword Open (ruled 2026-12-25). "Show all" changed its own label and nothing
 * else. It shows the whole of Pool A now, her own matches marked, and nothing of Pool B.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'open-2027' }),
  usePathname: () => '/e/open-2027/my-schedule',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchMe: vi.fn(async () => ({ ok: true, data: { type: 'claimed' } })),
  apiRequest: vi.fn(),
}));
vi.mock('../../../../src/components/me/use-my-schedule', () => ({ useMySchedule: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const own: ScheduleMatch = {
  id: 'm-1',
  roundCode: 'LSW-P1-M1',
  status: 'scheduled',
  scheduledAt: '2027-05-22T09:10:00Z',
  durationMinutes: 10,
  opponentName: 'Jeanne',
  redScore: 0,
  blueScore: 0,
  outcome: null,
  isRed: true,
  poolId: 'pool-a',
  poolName: 'Pool A',
  tournamentName: 'Longsword Open',
  tournamentId: 't-1',
  tournamentSlug: 'longsword',
  phase: 'pool',
  liceName: 'Piste 1',
};
const bout = (matchId: string, roundCode: string, over: object = {}) => ({
  matchId,
  roundCode,
  status: 'scheduled',
  scheduledAt: '2027-05-22T09:05:00Z',
  redFighterName: 'Zoé',
  redSideId: 'r-zoe',
  blueFighterName: 'Léa',
  blueSideId: 'r-lea',
  winnerSideId: null,
  redScore: 0,
  blueScore: 0,
  redRoundWins: 0,
  blueRoundWins: 0,
  duels: false,
  liceName: 'Piste 1',
  ...over,
});
const POOLS = {
  sideColors: { red: 'red', blue: 'blue' },
  timezone: 'UTC',
  pools: [
    {
      poolId: 'pool-a',
      poolName: 'Pool A',
      matches: [
        bout('m-1', 'LSW-P1-M1'),
        bout('m-2', 'LSW-P1-M2', {
          status: 'completed',
          winnerSideId: 'r-lea',
          redScore: 5,
          blueScore: 3,
        }),
        bout('m-3', 'LSW-P1-M3', { status: 'voided' }),
      ],
    },
    { poolId: 'pool-b', poolName: 'Pool B', matches: [bout('m-9', 'LSW-P2-M1')] },
  ],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(apiRequest).mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
async function show(matches: ScheduleMatch[], updatedAt = 1) {
  vi.mocked(useMySchedule).mockReturnValue({
    state: 'shown',
    schedule: {
      personId: 'p-anna',
      timezone: 'UTC',
      matches,
      refereeSlots: [],
      teaching: [],
      workshops: [],
    },
    updatedAt,
    offline: false,
    loading: false,
    refresh: () => undefined,
    retry: () => undefined,
  } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MySchedulePage />
      </I18nProvider>,
    ),
  );
}
const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const codes = () =>
  [...container.querySelectorAll('a[href*="/match/"]')].map(
    (card) => /LSW-P\d-M\d/.exec(card.textContent ?? '')?.[0],
  );

describe('"Show all" on my schedule', () => {
  it('shows the rest of her Pool, marks her own match, and goes back', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: POOLS } as never);
    await show([own]);
    expect(codes()).toEqual(['LSW-P1-M1']);
    expect(container.textContent).not.toContain('Your match');
    expect(apiRequest).not.toHaveBeenCalled();

    await press('Show all');
    expect(vi.mocked(apiRequest).mock.calls.map(([, path]) => path)).toEqual([
      '/api/v1/events/open-2027/tournaments/longsword/pools-with-matches',
    ]);
    expect(codes()).toEqual(['LSW-P1-M2', 'LSW-P1-M1']);
    expect(container.textContent!.split('Your match')).toHaveLength(2);
    expect(container.textContent).toContain('Zoé vs Léa');
    // The recorded winner is in bold, not the higher score.
    expect(container.querySelector('.font-mono .font-bold')!.textContent).toBe('3');
    // Another Fighter's bout beside hers is no clash of hers.
    expect(container.textContent).not.toContain('Conflicts with');
    expect(container.textContent).not.toContain("couldn't work out");

    await press('Focus on me');
    expect(codes()).toEqual(['LSW-P1-M1']);
  });

  it('says that the others could not be read, keeps her own, and reads again', async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({ ok: false, kind: 'network' } as never);
    await show([own]);
    await press('Show all');
    expect(container.textContent).toContain('We could not read all the matches of your Pools.');
    expect(codes()).toEqual(['LSW-P1-M1']);

    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: POOLS } as never);
    await press('Try again');
    expect(codes()).toEqual(['LSW-P1-M2', 'LSW-P1-M1']);
  });

  it('puts a Pool with no times yet in the order of its matches', async () => {
    const pools = [
      { ...POOLS.pools[0]!, matches: [2, 3, 10].map((n) => bout(`m-${n}`, `LSW-P1-M${n}`)) },
    ];
    for (const m of pools[0]!.matches) m.scheduledAt = null as never;
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: { ...POOLS, pools } } as never);
    const later = { ...own, id: 'm-4', roundCode: 'LSW-P1-M4', scheduledAt: null };
    await show([{ ...own, scheduledAt: null }, later]);
    await press('Show all');
    const order = [...container.querySelectorAll('a[href*="/match/"]')].map(
      (card) => /M\d+/.exec(card.textContent ?? '')?.[0],
    );
    expect(order).toEqual(['M1', 'M2', 'M3', 'M4', 'M10']);
  });

  it('shows the Tournament that could be read when another could not', async () => {
    vi.mocked(apiRequest).mockImplementation((async (_base: string, path: string) =>
      path.includes('/rapier/')
        ? { ok: false, kind: 'network' }
        : { ok: true, data: POOLS }) as never);
    const rapier = {
      ...own,
      id: 'r-1',
      roundCode: 'RAP-P1-M1',
      poolId: 'pool-r',
      tournamentSlug: 'rapier',
    };
    await show([own, rapier]);
    await press('Show all');
    expect(codes()).toContain('LSW-P1-M2');
    expect(container.textContent).toContain('We could not read all the matches of your Pools.');
  });

  it('reads the Pools again with each new read of her schedule', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: POOLS } as never);
    await show([own]);
    await press('Show all');
    await show([own], 2);
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it('goes back to her own day when her Pools go away while it is asked for', async () => {
    vi.mocked(apiRequest).mockReturnValue(new Promise(() => undefined) as never);
    await show([own]);
    await press('Show all');
    expect(container.textContent).toContain('Loading the other matches of your Pools…');
    await show([{ ...own, poolId: null, poolName: null, phase: 'bracket' }], 2);
    expect(container.textContent).not.toContain('Loading the other matches of your Pools…');
    expect(container.textContent).not.toContain('Your match');
  });

  it('is not offered to somebody with no Pool: it would show nothing more', async () => {
    await show([{ ...own, poolId: null, poolName: null, phase: 'bracket' }]);
    expect(button('Show all')).toBeUndefined();
  });
});
