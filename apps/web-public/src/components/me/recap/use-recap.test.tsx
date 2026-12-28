// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRecap, type RecapRead } from './use-recap';

/** Her recap read from the server: said when it failed, and never what another read of an earlier page answered. */

let root: Root;
let seen: { read: RecapRead; retry: () => void };
const asked: string[] = [];

function Probe({ eventId }: { eventId: string }) {
  seen = useRecap(eventId);
  return null;
}

/** `fetch` answering each address; an address that is not there never answers, until its read is ended. */
function answering(byPath: Record<string, () => Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      asked.push(path);
      const answer = byPath[path];
      if (answer) return Promise.resolve(answer());
      return new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('ended', 'AbortError')),
        ),
      );
    }),
  );
}

const PATH = '/api/v1/me/events/ev-1/recap';
const draw = (eventId = 'ev-1') =>
  act(async () => {
    root.render(<Probe eventId={eventId} />);
    await vi.advanceTimersByTimeAsync(0);
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  asked.length = 0;
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useRecap', () => {
  it('reads the recap of this Event', async () => {
    const answer = { ready: true, cards: [] };
    answering({ [PATH]: () => Response.json(answer) });
    await draw();
    expect(asked).toEqual([PATH]);
    expect(seen.read).toEqual(answer);
  });

  it('says that there is none yet', async () => {
    answering({ [PATH]: () => Response.json({ ready: false }) });
    await draw();
    expect(seen.read).toEqual({ ready: false });
  });

  it.each([
    ['a fault of the server', () => new Response(null, { status: 503 })],
    ['a body of another shape', () => Response.json({})],
    ['a recap with no cards in it', () => Response.json({ ready: true })],
  ])('says that it failed after %s, and reads again when asked', async (_, broken) => {
    let up = false;
    answering({ [PATH]: () => (up ? Response.json({ ready: false }) : broken()) });
    await draw();
    expect(seen.read).toBe('failed');
    up = true;
    await act(async () => {
      seen.retry();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(seen.read).toEqual({ ready: false });
  });

  it('ends a read that hangs, after 20 seconds', async () => {
    answering({});
    await draw();
    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(seen.read).toBe('loading');
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(seen.read).toBe('failed');
  });

  it('says nothing of a read that was left for another Event', async () => {
    answering({});
    await draw('ev-old');
    await draw();
    expect(seen.read).toBe('loading');
  });
});
