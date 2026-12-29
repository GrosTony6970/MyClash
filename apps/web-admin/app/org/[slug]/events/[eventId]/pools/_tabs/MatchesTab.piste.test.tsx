import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import { type } from '../../archived-page.fixtures';
import { MatchesTab } from './MatchesTab';

/**
 * The piste of a Pool bout, from the list of bouts. It goes through the schedule board's save, as the
 * bout's window on the bracket page does: a busy piste is refused. A refusal was a line in the console,
 * and the organiser read a piste nobody had saved.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const AT = '2026-12-19T10:00:00+00:00';
const BOUT = {
  ...{ id: 'm-1', pool_id: 'pool-1', round_number: 1, status: 'scheduled', lice_id: 'L1' },
  ...{ red_registration_id: 'r', blue_registration_id: 'b', red_name: 'Ana', blue_name: 'Ben' },
  ...{ red_club_abbrev: null, blue_club_abbrev: null, red_score: null, blue_score: null },
  ...{ winner_registration_id: null, match_number_label: 'M1', roundCode: 'LSW-P1-M1' },
  referees: [],
};
const POOLS = '/api/v1/tournaments/t-1/pools-with-matches';
const READS: Record<string, unknown> = {
  [POOLS]: [{ poolId: 'pool-1', poolName: 'Pool A', matches: [BOUT] }],
  '/api/v1/tournaments/t-1': {},
  '/api/v1/events/ev1/lices': [
    { id: 'L1', name: 'Piste 1' },
    { id: 'L2', name: 'Piste 2' },
  ],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/tournaments/t-1/pool-match-role-config': { roles: [] },
  '/api/v1/matches/m-1': { ...BOUT, scheduled_at: AT },
};
const BUSY = {
  ...{ ok: false, kind: 'http', status: 409, code: 'piste_busy', detail: 'English of the API' },
  ...{ details: null, validationErrors: null },
};

let sent: unknown[];
let refusal: unknown;
let readsFail: boolean;
let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  [sent, refusal, readsFail] = [[], null, false];
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string, init) => {
    if (init?.method) {
      sent.push([init.method, path, init.body]);
      return (refusal ?? { ok: true, data: {} }) as never;
    }
    if (readsFail && path === POOLS) return { ok: false, kind: 'network' } as never;
    if (!(path in READS)) throw new Error(`unexpected request ${path}`);
    return { ok: true, data: READS[path] } as never;
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MatchesTab
          tournamentId="t-1"
          poolPhaseId="p"
          slug="org"
          eventId="ev1"
          isReadOnly={false}
        />
      </I18nProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const pisteOf = (part: 'tbody' | 'thead') =>
  container.querySelector(part)!.querySelector<HTMLSelectElement>('select')!;
const pick = (part: 'tbody' | 'thead', piste: string) =>
  act(async () => type(pisteOf(part), piste));

describe('the piste of a Pool bout, from the list of bouts', () => {
  it("goes through the board's save, at the time the bout has", async () => {
    await pick('tbody', 'L2');
    const placement = { matchId: 'm-1', liceId: 'L2', scheduledAt: AT, pinned: true };
    expect(sent).toEqual([
      ['POST', '/api/v1/events/ev1/schedule/placements', { placements: [placement] }],
    ]);
    expect(pisteOf('tbody').value).toBe('L2');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ['', false],
    [', with the list not read again', true],
  ])('refused, it says why and shows the piste it has%s', async (_, failing) => {
    [refusal, readsFail] = [BUSY, failing];
    await pick('tbody', 'L2');
    const said = container.querySelector('[role="alert"]')?.textContent;
    expect(said).toContain('That piste is busy at that time');
    expect(pisteOf('tbody').value).toBe('L1');
    // The next pick that is taken puts the words away.
    [refusal, readsFail] = [null, false];
    await pick('tbody', 'L2');
    expect(container.textContent).not.toContain('That piste is busy at that time');
  });

  it('takes one pick at a time: two on their way could land in the other order', async () => {
    let land = () => {};
    const answers = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (base, path, init) => {
      if (init?.method) await new Promise<void>((resolve) => (land = resolve));
      return answers(base, path, init);
    });
    await pick('tbody', 'L2');
    expect([pisteOf('tbody').disabled, pisteOf('thead').disabled]).toEqual([true, true]);
    await act(async () => land());
    expect([pisteOf('tbody').disabled, pisteOf('thead').disabled]).toEqual([false, false]);
  });

  it('the piste of the whole Pool, refused, says it too', async () => {
    refusal = { ...BUSY, status: 500, code: null, detail: null };
    await pick('thead', 'L2');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(pisteOf('tbody').value).toBe('L1');
  });
});
