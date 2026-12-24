// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_PAGE_REFRESH_GAP_MS, TeamPageRefresh } from './TeamPageRefresh';

/**
 * The team page is drawn again while its bouts change (call 13), at most once per 10 s for the
 * two bindings together (review pass 2, MINOR 10): every Exchange of a bout updates its row, and
 * each draw prices all the team's bouts.
 */
interface Binding {
  channelName: string;
  table: string;
  filter: string;
  onEvent: () => void;
  onFallbackPoll: () => void;
}

const wire = vi.hoisted(() => {
  const refresh = vi.fn();
  // One router for the page's life, as Next's `useRouter` gives.
  return { bindings: new Map<string, unknown>(), refresh, router: { refresh }, ask: vi.fn() };
});

vi.mock('../../../../../../../src/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (opts: Binding) => {
    wire.bindings.set(opts.filter, opts);
    return null;
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => wire.router }));
const kept = vi.hoisted(() => ({ at: null as number | null }));
vi.mock('../../../../../../../src/lib/kept-pages', () => ({ keptAt: () => kept.at }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LYON = 'team-lyon';
const red = () => wire.bindings.get(`red_team_id=eq.${LYON}`) as Binding;
const blue = () => wire.bindings.get(`blue_team_id=eq.${LYON}`) as Binding;

let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  wire.bindings.clear();
  wire.refresh.mockReset();
  wire.ask.mockReset().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', wire.ask);
  kept.at = null;
  root = createRoot(document.createElement('div'));
  act(() => root.render(<TeamPageRefresh teamId={LYON} />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the team page draws itself again', () => {
  it('watches the team`s bouts as red and as blue, on `matches`', async () => {
    expect(red()).toMatchObject({ table: 'matches', channelName: `team-page-red-${LYON}` });
    expect(blue()).toMatchObject({ table: 'matches', channelName: `team-page-blue-${LYON}` });
  });

  it('two changes within 10 s, one on each binding, draw it once; the second at the gap`s end', async () => {
    await after(TEAM_PAGE_REFRESH_GAP_MS);

    red().onEvent();
    blue().onEvent();
    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(1);

    await after(TEAM_PAGE_REFRESH_GAP_MS - 1);
    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
    await after(1);
    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(2);
  });

  it('a change right after the page was drawn waits for the end of the gap', async () => {
    await after(3_000);
    red().onEvent();
    await after(0);
    expect(wire.refresh).not.toHaveBeenCalled();

    await after(7_000);
    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });

  it('with the socket down, both bindings poll and the page is drawn once', async () => {
    await after(TEAM_PAGE_REFRESH_GAP_MS);

    red().onFallbackPoll();
    blue().onFallbackPoll();

    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });

  it('with no network it draws nothing: the phone would load its copy again and again', async () => {
    wire.ask.mockRejectedValue(new TypeError('Failed to fetch'));
    await after(TEAM_PAGE_REFRESH_GAP_MS);
    red().onFallbackPoll();
    await after(TEAM_PAGE_REFRESH_GAP_MS * 3);
    expect(wire.ask).toHaveBeenCalled();
    expect(wire.refresh).not.toHaveBeenCalled();
    // An error is an answer: the page is drawn, and says what it says.
    wire.ask.mockResolvedValue(new Response(null, { status: 503 }));
    red().onFallbackPoll();
    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });

  it('a copy the phone kept stays as it was: on slow wifi it would load itself again and again', async () => {
    kept.at = 1;
    await after(TEAM_PAGE_REFRESH_GAP_MS);
    red().onFallbackPoll();
    await after(TEAM_PAGE_REFRESH_GAP_MS);
    expect(wire.refresh).not.toHaveBeenCalled();
    expect(wire.ask).not.toHaveBeenCalled();
  });

  it('an answer that lands after the page is left draws nothing', async () => {
    let land: (answer: unknown) => void = () => undefined;
    wire.ask.mockReturnValue(new Promise((done) => (land = done)));
    await after(TEAM_PAGE_REFRESH_GAP_MS);
    red().onEvent();
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    land(new Response());
    await after(0);
    expect(wire.refresh).not.toHaveBeenCalled();
  });

  it('a page closed drops the draw still waiting', async () => {
    red().onEvent();
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));

    await after(TEAM_PAGE_REFRESH_GAP_MS);
    await after(0);
    expect(wire.refresh).not.toHaveBeenCalled();
  });

  it('an event that lands after the page is left draws nothing (closing review 2, M7)', async () => {
    const late = red();
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));

    // The channel's removal is async: one more event reaches the page that was left.
    await after(TEAM_PAGE_REFRESH_GAP_MS);
    late.onEvent();
    await after(TEAM_PAGE_REFRESH_GAP_MS);
    await after(0);
    expect(wire.refresh).not.toHaveBeenCalled();
  });

  it('under StrictMode`s mount, unmount and mount, the page still draws itself again', async () => {
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    act(() =>
      root.render(
        <StrictMode>
          <TeamPageRefresh teamId={LYON} />
        </StrictMode>,
      ),
    );

    await after(TEAM_PAGE_REFRESH_GAP_MS);
    red().onEvent();
    await after(0);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });
});
