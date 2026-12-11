import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import {
  bracket,
  bracketReads,
  modeSelect,
  serve,
  server,
  topNBox,
} from './page.populate-choice.fixtures';

/**
 * The bracket page's fill choice starts from the stored one (slice 9, Bug 1; Call 3, Race 2).
 *
 * The bracket read sends the choice of the last fill: "Top N of each Pool" and its N, or
 * "Overall". The page took neither, so its form said "Overall" on every load, and Marc's next
 * press undid a top-3 fill. The form now takes the stored pair, but only when the SAVED pair
 * changed since it last took one: the 30 s re-read must not undo a choice Marc made and has not
 * pressed yet, and another organiser's fill must still show. A switch of Tournament starts from
 * that Tournament's own stored pair.
 */

const realtime = vi.hoisted(() => ({ poll: null as (() => void) | null }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams('tournamentId=t1'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'draft' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({
  // The 30 s re-read (ruling 110a) is the fallback poll: the test runs it when the story says.
  useRealtimeWithFallback: (opts: { onFallbackPoll: () => void }) => {
    realtime.poll = opts.onFallbackPoll;
  },
}));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  realtime.poll = null;
  serve();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage() {
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <BracketPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

const mode = () => modeSelect(container).value;
const box = () => topNBox(container)?.value ?? null;

async function pickMode(value: 'overall' | 'top-n-per-pool') {
  await act(async () => {
    const select = modeSelect(container);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function click(text: string) {
  const found = [...document.body.querySelectorAll('button')].filter(
    (button) => button.textContent?.trim() === text,
  );
  expect(found.length, `no button "${text}"`).toBeGreaterThan(0);
  await act(async () => found[0]!.click());
  await settle();
}

async function poll() {
  expect(realtime.poll, 'the page registered no poll').not.toBeNull();
  await act(async () => realtime.poll!());
  await settle();
}

describe('the bracket page’s fill choice starts from the stored one', () => {
  it('a stored top 3: the form shows it, and the button sends it', async () => {
    server.saved = { t1: bracket('top-n-per-pool', 3) };
    await openPage();

    // Base: "overall", no box, and the press sent { seedingMode: 'overall' }.
    expect(mode()).toBe('top-n-per-pool');
    expect(box()).toBe('3');

    await click('Auto-populate bracket');
    expect(server.fills).toEqual([{ seedingMode: 'top-n-per-pool', topNPerPool: 3 }]);
  });

  it('a re-read with the same stored pair keeps the choice Marc has not pressed yet', async () => {
    server.saved = { t1: bracket('top-n-per-pool', 3) };
    await openPage();
    expect(mode()).toBe('top-n-per-pool');

    await pickMode('overall');
    const before = bracketReads('t1');
    await poll();

    expect(bracketReads('t1')).toBe(before + 1);
    expect(mode()).toBe('overall');
    expect(box()).toBeNull();
  });

  it('a re-read with a new stored pair shows another organiser’s fill', async () => {
    server.saved = { t1: bracket('overall', null) };
    await openPage();
    expect(mode()).toBe('overall');

    server.saved = { t1: bracket('top-n-per-pool', 4) };
    await poll();

    expect(mode()).toBe('top-n-per-pool');
    expect(box()).toBe('4');
  });

  it('a bracket never filled: "Overall", and an empty box', async () => {
    server.saved = { t1: bracket(null, null) };
    await openPage();

    expect(mode()).toBe('overall');
    expect(box()).toBeNull();
    await pickMode('top-n-per-pool');
    expect(box()).toBe('');
  });

  it('a bracket deleted and made again takes its own stored pair, even the same one', async () => {
    server.saved = { t1: bracket('top-n-per-pool', 3) };
    await openPage();
    await pickMode('overall');

    // Another organiser deletes the bracket, makes it again, and fills it with the top 3.
    server.saved = { t1: null };
    await poll();
    server.saved = { t1: bracket('top-n-per-pool', 3) };
    await poll();

    expect(mode()).toBe('top-n-per-pool');
    expect(box()).toBe('3');
  });

  it('a regenerated bracket’s own answer resets the form: nothing stored yet', async () => {
    server.saved = { t1: bracket('top-n-per-pool', 3) };
    await openPage();
    expect(mode()).toBe('top-n-per-pool');

    // The re-read after the draw fails, so only the draw's own answer tells the form.
    server.failingReads = 1;
    await click('Regenerate bracket');
    await click('Yes, regenerate');

    expect(mode()).toBe('overall');
    expect(box()).toBeNull();
  });

  it('a switch of Tournament starts from that Tournament’s stored pair', async () => {
    server.saved = { t1: bracket('top-n-per-pool', 3), t2: bracket('top-n-per-pool', 3) };
    await openPage();
    await pickMode('overall');

    await click('Sabre');

    expect(bracketReads('t2')).toBe(1);
    expect(mode()).toBe('top-n-per-pool');
    expect(box()).toBe('3');
  });
});
