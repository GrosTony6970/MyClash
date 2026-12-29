import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { bracket, bracketReads, modeSelect, serve, server } from './page.populate-choice.fixtures';

/**
 * The bracket page's fill choice starts from the stored one (slice 9, Bug 1; Call 3, Race 2;
 * slice 10 Call 7, ruling 1393).
 *
 * The bracket read sends the mode of the last fill: "By Pool place" or "Overall rank" (there is
 * no N any more). The page once took none, so its form said "Overall" on every load, and Marc's
 * next press undid a fill by Pool place. The form now takes the stored mode, but only when the
 * SAVED mode changed since it last took one: the 30 s re-read must not undo a choice Marc made
 * and has not pressed yet, and another organiser's fill must still show. A switch of Tournament
 * starts from that Tournament's own stored mode. A mode the page does not know (stored before
 * the rename, on a stack not wiped) reads as "Overall rank".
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
vi.mock('@/components/WhatGoes', () => ({
  WhatGoes: (of: { tournamentId: string; phaseId?: string | null }) =>
    `numbers of ${of.tournamentId} ${of.phaseId}`,
}));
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
/** The words of the option the select shows. */
const shown = () => {
  const select = modeSelect(container);
  return select.options[select.selectedIndex]?.textContent?.trim();
};

async function pickMode(value: 'overall' | 'by-pool-place') {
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
  it('a stored Pool place: the form shows it, and the button sends { seedingMode: by-pool-place }', async () => {
    server.saved = { t1: bracket('by-pool-place') };
    await openPage();

    // Base (slice 9, before the rename): "overall", and the press sent { seedingMode: 'overall' }.
    expect(mode()).toBe('by-pool-place');
    expect(shown()).toBe('By Pool place');

    await click('Auto-populate bracket');
    expect(server.fills).toEqual([{ seedingMode: 'by-pool-place' }]);
  });

  it('no "Top N" box beside the choice, whichever mode is picked (ruling 1393)', async () => {
    server.saved = { t1: bracket('overall') };
    await openPage();
    await pickMode('by-pool-place');

    // Base: a number box labelled "Top N" beside the select, by Pool place.
    const row = modeSelect(container).closest('label')!.parentElement!;
    expect(row.querySelectorAll('input')).toHaveLength(0);
    expect(container.textContent).not.toContain('Top N');
  });

  it('a mode stored before the rename (a stack not wiped): "Overall rank", and the button sends overall', async () => {
    server.saved = { t1: bracket('top-n-per-pool' as never) };
    await openPage();

    // Base (the rename without the check): the form held the unknown mode and the button sent
    // it, refused 400 by the strict request.
    expect(mode()).toBe('overall');
    expect(shown()).toBe('Overall rank');
    await click('Auto-populate bracket');
    expect(server.fills).toEqual([{ seedingMode: 'overall' }]);
  });

  it('a re-read with the same stored mode keeps the choice Marc has not pressed yet', async () => {
    server.saved = { t1: bracket('by-pool-place') };
    await openPage();
    expect(mode()).toBe('by-pool-place');

    await pickMode('overall');
    const before = bracketReads('t1');
    await poll();

    expect(bracketReads('t1')).toBe(before + 1);
    expect(mode()).toBe('overall');
  });

  it('a re-read with a new stored mode shows another organiser’s fill', async () => {
    server.saved = { t1: bracket('overall') };
    await openPage();
    expect(mode()).toBe('overall');

    server.saved = { t1: bracket('by-pool-place') };
    await poll();

    expect(mode()).toBe('by-pool-place');
  });

  it('a bracket never filled: "Overall rank"', async () => {
    server.saved = { t1: bracket(null) };
    await openPage();

    expect(mode()).toBe('overall');
    expect(shown()).toBe('Overall rank');
  });

  it('a bracket deleted and made again takes its own stored mode, even the same one', async () => {
    server.saved = { t1: bracket('by-pool-place') };
    await openPage();
    await pickMode('overall');

    // Another organiser deletes the bracket, makes it again, and fills it by Pool place.
    server.saved = { t1: null };
    await poll();
    server.saved = { t1: bracket('by-pool-place') };
    await poll();

    expect(mode()).toBe('by-pool-place');
  });

  it('a regenerated bracket’s own answer resets the form: nothing stored yet', async () => {
    server.saved = { t1: bracket('by-pool-place') };
    await openPage();
    expect(mode()).toBe('by-pool-place');

    // The re-read after the draw fails, so only the draw's own answer tells the form.
    server.failingReads = 1;
    await click('Regenerate bracket');
    await click('Yes, regenerate');

    expect(mode()).toBe('overall');
  });

  it('a switch of Tournament starts from that Tournament’s stored mode', async () => {
    server.saved = { t1: bracket('by-pool-place'), t2: bracket('by-pool-place') };
    await openPage();
    await pickMode('overall');

    await click('Sabre');

    expect(bracketReads('t2')).toBe(1);
    expect(mode()).toBe('by-pool-place');
  });
});
