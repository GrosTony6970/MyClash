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
  return { bindings: new Map<string, unknown>(), refresh, router: { refresh } };
});

// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
vi.mock('../../../../../../../src/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (opts: Binding) => {
    wire.bindings.set(opts.filter, opts);
    return null;
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => wire.router }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LYON = 'team-lyon';
const red = () => wire.bindings.get(`red_team_id=eq.${LYON}`) as Binding;
const blue = () => wire.bindings.get(`blue_team_id=eq.${LYON}`) as Binding;

let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  wire.bindings.clear();
  wire.refresh.mockReset();
  root = createRoot(document.createElement('div'));
  act(() => root.render(<TeamPageRefresh teamId={LYON} />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const after = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('the team page draws itself again', () => {
  it('watches the team`s bouts as red and as blue, on `matches`', () => {
    expect(red()).toMatchObject({ table: 'matches', channelName: `team-page-red-${LYON}` });
    expect(blue()).toMatchObject({ table: 'matches', channelName: `team-page-blue-${LYON}` });
  });

  it('two changes within 10 s, one on each binding, draw it once; the second at the gap`s end', () => {
    after(TEAM_PAGE_REFRESH_GAP_MS);

    red().onEvent();
    blue().onEvent();
    expect(wire.refresh).toHaveBeenCalledTimes(1);

    after(TEAM_PAGE_REFRESH_GAP_MS - 1);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
    after(1);
    expect(wire.refresh).toHaveBeenCalledTimes(2);
  });

  it('a change right after the page was drawn waits for the end of the gap', () => {
    after(3_000);
    red().onEvent();
    expect(wire.refresh).not.toHaveBeenCalled();

    after(7_000);
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });

  it('with the socket down, both bindings poll and the page is drawn once', () => {
    after(TEAM_PAGE_REFRESH_GAP_MS);

    red().onFallbackPoll();
    blue().onFallbackPoll();

    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });

  it('a page closed drops the draw still waiting', () => {
    red().onEvent();
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));

    after(TEAM_PAGE_REFRESH_GAP_MS);
    expect(wire.refresh).not.toHaveBeenCalled();
  });

  it('an event that lands after the page is left draws nothing (closing review 2, M7)', () => {
    const late = red();
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));

    // The channel's removal is async: one more event reaches the page that was left.
    after(TEAM_PAGE_REFRESH_GAP_MS);
    late.onEvent();
    after(TEAM_PAGE_REFRESH_GAP_MS);
    expect(wire.refresh).not.toHaveBeenCalled();
  });

  it('under StrictMode`s mount, unmount and mount, the page still draws itself again', () => {
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    act(() =>
      root.render(
        <StrictMode>
          <TeamPageRefresh teamId={LYON} />
        </StrictMode>,
      ),
    );

    after(TEAM_PAGE_REFRESH_GAP_MS);
    red().onEvent();
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });
});
