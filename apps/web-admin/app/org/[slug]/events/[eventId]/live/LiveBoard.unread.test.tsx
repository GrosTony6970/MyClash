/**
 * The Live board and its wall, never read (review of 2026-12-25): both said "Loading" for as long as
 * the server refused. The poll goes on; a board read once keeps its rows, as before.
 */
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { mkRow } from '@/lib/live-board/live-board.fixtures';
import { LiveWall } from '../../../../../display/wall/[eventId]/LiveWall';
import { FAILED_READ, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { LiveBoard } from './LiveBoard';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useSecondsClock: () => ({ nowMs: Date.parse('2026-07-21T10:00:00Z') }),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const BOARD = { rows: [mkRow({})], progress: null, accounts: [], eventSlug: 'open' };
const EVENT = { '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'running' } };
const BOARD_READ = '/api/v1/events/ev1/live-board';
const UNREAD = 'Could not load the board.';
const text = () => document.body.textContent ?? '';

let page: OpenedPage;
let down: boolean;
afterEach(() => page.unmount());

async function open(screen: React.ReactNode) {
  down = true;
  // The board's own read answers `FAILED_READ`, as given, until the test says otherwise.
  page = await openEventPage(screen, { ...EVENT, [BOARD_READ]: FAILED_READ });
  const others = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    String(url).endsWith(BOARD_READ) && !down
      ? new Response(JSON.stringify(BOARD), { status: 200 })
      : others(url, init),
  );
}

describe('a board that was never read', () => {
  it('says so, and Retry reads it', async () => {
    await open(<LiveBoard slug="club" eventId="ev1" />);
    expect(text()).toContain(UNREAD);
    expect(text()).not.toContain('Loading');
    down = false;
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await page.settle();
    expect(document.querySelector('[data-testid="live-row"]')).not.toBeNull();
    expect(text()).not.toContain(UNREAD);
  });

  it('is said on the wall too, where nobody can press', async () => {
    await open(<LiveWall eventId="ev1" />);
    expect(text()).toContain(UNREAD);
    expect(text()).not.toContain('Loading');
    expect(document.querySelector('button')).toBeNull();
  });
});
