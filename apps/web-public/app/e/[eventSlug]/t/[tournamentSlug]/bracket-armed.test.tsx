// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UseRealtimeOptions } from '@/lib/supabase-browser';
import { I18nProvider } from '@/i18n/I18nProvider';
import { bracketArmed } from './bracket-armed';
import { BracketLive } from './BracketLive';
import type { BracketSlot } from './tournament-data';

/**
 * When a change on the public bracket may move. The browser suite has no socket, so the channel's
 * half is held here: a spectator opens the bracket on a good network, nothing is read, and the first
 * winner must still be stamped.
 */
const page = vi.hoisted(() => ({
  keptAt: null as number | null,
  status: null as string | null,
  channel: null as UseRealtimeOptions | null,
}));
vi.mock('@/lib/kept-pages', () => ({ keptAt: () => page.keptAt, onMove: () => () => undefined }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/e/open/t/epee',
}));
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (options: UseRealtimeOptions) => {
    page.channel = options;
    return page.status;
  },
}));

describe('bracketArmed', () => {
  it.each([
    [{ hasRead: false, channelStatus: null, inCopy: false }, false],
    [{ hasRead: false, channelStatus: 'SUBSCRIBED', inCopy: false }, true],
    [{ hasRead: false, channelStatus: 'CHANNEL_ERROR', inCopy: false }, false],
    [{ hasRead: true, channelStatus: 'CHANNEL_ERROR', inCopy: false }, true],
    [{ hasRead: true, channelStatus: null, inCopy: false }, true],
    [{ hasRead: false, channelStatus: 'SUBSCRIBED', inCopy: true }, false],
    [{ hasRead: true, channelStatus: 'SUBSCRIBED', inCopy: true }, true],
  ])('%j: %s', (surface, armed) => {
    expect(bracketArmed(surface)).toBe(armed);
  });
});

const SLOT = {
  id: 'final',
  round: 1,
  position: 1,
  redFighterName: 'Ada Lovelace',
  blueFighterName: 'Mary Somerville',
  redClubAbbrev: null,
  blueClubAbbrev: null,
  redScore: 0,
  blueScore: 0,
  redSideId: 'reg-ada',
  blueSideId: 'reg-mary',
  winnerSideId: null,
  red: null,
  blue: null,
  status: 'scheduled',
  matchId: 'bout-1',
  referees: [],
} as unknown as BracketSlot;
const WON = { ...SLOT, status: 'completed', winnerSideId: 'reg-ada', redScore: 5, blueScore: 3 };

describe('the first winner after the page opened', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    // The timer that ends a movement stands still: a slow machine must not end it before the look.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(page, { keptAt: null, status: null, channel: null });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ bracketSlots: [WON] })),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const stamped = () => [...host.querySelectorAll('.motion-stamp')].map((one) => one.textContent);

  /** Opens the bracket; then a bout ends, and the channel (or the poll) has the page read. */
  async function openThenWin() {
    await act(async () =>
      root.render(
        <I18nProvider locale="en">
          <BracketLive
            eventSlug="open"
            tournamentSlug="epee"
            initialSlots={[SLOT]}
            bracketSize={2}
            rounds={1}
            weapon={null}
            tournamentName="Epee"
            teams={false}
          />
        </I18nProvider>,
      ),
    );
    await act(async () => page.channel!.onFallbackPoll());
    expect(host.textContent).toContain('5');
  }

  it('is stamped when the channel is up, though the page has read nothing', async () => {
    page.status = 'SUBSCRIBED';
    await openThenWin();
    expect(stamped()).toEqual(['5']);
  });

  it('is still when it comes with the first read of a page with no channel', async () => {
    await openThenWin();
    expect(stamped()).toEqual([]);
  });

  it('is still when it corrects a page the phone kept, channel or not', async () => {
    page.status = 'SUBSCRIBED';
    page.keptAt = 1;
    await openThenWin();
    expect(stamped()).toEqual([]);
  });
});
