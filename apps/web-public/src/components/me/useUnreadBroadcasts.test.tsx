// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnreadBroadcasts } from './useUnreadBroadcasts';

/**
 * The unread badge of the personal space. A Fighter came back more than an hour after the last
 * visit: the login had lapsed, the read answered 401, and a raw fetch took that for "signed out",
 * so the badge stayed empty although the organiser had sent messages (old-code review F2). The
 * read now renews the login once and retries.
 */
const API = 'https://api.test';
const BROADCASTS = `${API}/api/v1/notifications/broadcasts`;

function Badge() {
  return <span>{useUnreadBroadcasts(API)}</span>;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  window.localStorage.setItem('myclash:notifications:lastSeenAt', String(Date.parse('2026-12-01')));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('the unread badge after the login hour', () => {
  it('renews the login once, reads again, and counts the new message', async () => {
    const reads: string[] = [];
    let broadcastReads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        reads.push(url);
        if (url === `${API}/api/v1/me`) return json(200, { type: 'claimed' });
        broadcastReads += 1;
        return broadcastReads === 1
          ? json(401, { title: 'Unauthorized' })
          : json(200, [{ id: 'b-1', createdAt: '2026-12-20T10:00:00Z' }]);
      }),
    );

    await act(async () => root.render(<Badge />));
    await vi.waitFor(() => expect(container.textContent).toBe('1'));
    expect(reads).toEqual([BROADCASTS, `${API}/api/v1/me`, BROADCASTS]);
  });

  it('leaves the count as it is when the reader is really signed out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === `${API}/api/v1/me` ? json(200, { type: 'anonymous' }) : json(401, {}),
      ),
    );

    await act(async () => root.render(<Badge />));
    await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe('0');
  });
});
