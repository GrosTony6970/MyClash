// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationsSummary } from './useNotificationsSummary';

/**
 * The super-admin bell. A platform viewer left the console open: after the login hour every read
 * answered 401, and the bell kept its last count with no sign it was stale (old-code review D2).
 * The read now renews the login once; a read still refused shows no count; a network failure keeps
 * the last one.
 */
const API = 'https://api.test';
const SUMMARY = { reviewQueue: 2, aiFindings: 1, notRead: [], total: 3 };

function Bell() {
  const summary = useNotificationsSummary(API, true);
  const total = typeof summary === 'object' ? summary?.total : summary;
  return <output data-total={String(total ?? 'none')} />;
}

let container: HTMLDivElement;
const shown = () => container.querySelector('output')?.getAttribute('data-total');
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function answer(steps: Array<(url: string) => Response | Promise<Response>>) {
  const queue = [...steps];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const step = queue.shift();
      if (!step) throw new Error(`no answer left for ${url}`);
      return step(url);
    }),
  );
}

describe('the super-admin bell after the login hour', () => {
  it('renews the login and shows the fresh count', async () => {
    answer([
      () => json(401, {}),
      (url) => (url.endsWith('/api/v1/me') ? json(200, { type: 'claimed' }) : json(500, {})),
      () => json(200, SUMMARY),
    ]);
    await act(async () => root.render(<Bell />));
    await vi.waitFor(() => expect(shown()).toBe('3'));
  });

  it('shows no count once the read is still refused, rather than a stale one', async () => {
    answer([() => json(200, SUMMARY), () => json(401, {}), () => json(200, { type: 'anonymous' })]);
    await act(async () => root.render(<Bell />));
    await vi.waitFor(() => expect(shown()).toBe('3'));

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    await vi.waitFor(() => expect(shown()).toBe('none'));
  });

  it('says that it has no count when the first read fails, until one lands', async () => {
    answer([() => json(500, {}), () => json(200, SUMMARY)]);
    await act(async () => root.render(<Bell />));
    await vi.waitFor(() => expect(shown()).toBe('not read'));

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    await vi.waitFor(() => expect(shown()).toBe('3'));
  });

  // During a deploy the new console meets the old API for a minute, whose answer has no `notRead`.
  // The bell read it anyway, and the whole console fell with it (CI, 2026-12-23).
  it.each([[{ reviewQueue: 2, total: 2 }], [[]], [null]])(
    'an answer that is not the bell’s is no count: %j',
    async (body) => {
      answer([() => json(200, body), () => json(200, SUMMARY), () => json(200, body)]);
      await act(async () => root.render(<Bell />));
      await vi.waitFor(() => expect(shown()).toBe('not read'));

      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      await vi.waitFor(() => expect(shown()).toBe('3'));
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
      expect(shown()).toBe('3');
    },
  );

  it('keeps the last count through a network failure', async () => {
    answer([() => json(200, SUMMARY), () => Promise.reject(new TypeError('Failed to fetch'))]);
    await act(async () => root.render(<Bell />));
    await vi.waitFor(() => expect(shown()).toBe('3'));

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('3');
  });
});
