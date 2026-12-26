// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMyEvents } from './hooks';
import { forgetSchedules } from './schedule-copy';

/**
 * "My events" read loudly (ruling 461): a failed read is said, with Try again, never read as no
 * Events; and a login over an hour old is renewed as on every other screen (`renew-login.ts`).
 */

type Answer = { status: number; body?: unknown };

let container: HTMLDivElement;
let root: Root;
let seen: ReturnType<typeof useMyEvents>;
let calls: string[];

function Probe({ slug }: { slug?: string }) {
  seen = useMyEvents(slug);
  return null;
}

/** `fetch` answering each address from its own list, in turn; the last answer repeats. */
function answering(byPath: Record<string, Answer[]>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = new URL(input).pathname;
      calls.push(path);
      const list = byPath[path] ?? [{ status: 500 }];
      const { status, body } = list.length > 1 ? list.shift()! : list[0]!;
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    }),
  );
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const EVENTS = [{ event: { id: 'ev-1', slug: 'lyon' } }];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useMyEvents', () => {
  it('says a failed read, and Try again reads it once more', async () => {
    answering({ '/api/v1/me/events': [{ status: 500 }, { status: 200, body: EVENTS }] });
    act(() => root.render(<Probe />));
    await settle();
    expect(seen).toMatchObject({ error: true, loading: false });

    act(() => seen.retry());
    expect(seen).toMatchObject({ error: false, loading: true });
    await settle();
    expect(seen).toMatchObject({ error: false, loading: false, events: EVENTS });
  });

  it('tells a login that ended from a read that failed: no Retry brings it back', async () => {
    answering({ '/api/v1/me/events': [{ status: 401 }], '/api/v1/me': [{ status: 401 }] });
    act(() => root.render(<Probe />));
    await settle();
    expect(seen).toMatchObject({ error: true, signedOut: true });
  });

  it('a read that failed is not a login that ended', async () => {
    answering({ '/api/v1/me/events': [{ status: 500 }] });
    act(() => root.render(<Probe />));
    await settle();
    expect(seen).toMatchObject({ error: true, signedOut: false });
  });

  it('reads a body that is not a list as a failed read', async () => {
    answering({ '/api/v1/me/events': [{ status: 200, body: {} }] });
    act(() => root.render(<Probe />));
    await settle();
    expect(seen.error).toBe(true);
  });

  it('a page that leaves aborts its read', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }),
    );
    act(() => root.render(<Probe />));
    await settle();
    expect(signal?.aborted).toBe(false);
    act(() => root.render(<></>));
    expect(signal?.aborted).toBe(true);
  });

  const COPY = [{ event: { id: 'ev-2', slug: 'dijon' } }];
  const keep = () => localStorage.setItem('myclash:my-events', JSON.stringify(COPY));

  it('shows the phone`s copy first, then the server`s list, which it keeps', async () => {
    keep();
    answering({ '/api/v1/me/events': [{ status: 200, body: EVENTS }] });
    act(() => root.render(<Probe slug="dijon" />));
    expect(seen).toMatchObject({ error: false, loading: false, events: COPY });
    await settle();
    expect(seen.events).toEqual(EVENTS);
    expect(JSON.parse(localStorage.getItem('myclash:my-events')!)).toEqual(EVENTS);
  });

  it.each<[string, string | undefined, unknown[]]>([
    ['a copy that does not hold this Event', 'lyon', COPY],
    ['an empty copy', 'dijon', []],
    ['the list of all her Events', undefined, COPY],
  ])(
    '%s says nothing: loading, then a failed read is said (ruling 461)',
    async (_w, slug, copy) => {
      localStorage.setItem('myclash:my-events', JSON.stringify(copy));
      answering({ '/api/v1/me/events': [{ status: 500 }] });
      act(() => root.render(<Probe slug={slug} />));
      expect(seen).toMatchObject({ loading: true, events: null });
      await settle();
      expect(seen).toMatchObject({ error: true, loading: false });
    },
  );

  it.each([[500], [403]])('stays on the copy when the server answers %i', async (status) => {
    keep();
    answering({ '/api/v1/me/events': [{ status, body: {} }] });
    act(() => root.render(<Probe slug="dijon" />));
    await settle();
    expect(seen).toMatchObject({ error: false, events: COPY });
    expect(localStorage.getItem('myclash:my-events')).not.toBeNull();
  });

  it('drops the copy when the server knows nobody here', async () => {
    keep();
    answering({ '/api/v1/me/events': [{ status: 401 }], '/api/v1/me': [{ status: 401 }] });
    act(() => root.render(<Probe slug="dijon" />));
    await settle();
    expect(seen).toMatchObject({ error: true, events: [] });
    expect(localStorage.getItem('myclash:my-events')).toBeNull();
  });

  it.each([
    ['with no copy it says so', false],
    ['with a copy it stays on it', true],
  ])('ends a read that hangs after 20 seconds: %s', async (_name, held) => {
    if (held) keep();
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: string, init?: RequestInit) =>
          new Promise<Response>((_done, fail) => {
            init?.signal?.addEventListener('abort', () =>
              fail(new DOMException('x', 'AbortError')),
            );
          }),
      ),
    );
    act(() => root.render(<Probe slug="dijon" />));
    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(seen).toMatchObject({ error: false, loading: !held });
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(seen).toMatchObject({ error: !held, loading: false, events: held ? COPY : [] });
  });

  it('she leaves while her list is on its way: it is neither shown nor kept, and it is asked again', async () => {
    keep();
    const land: ((answer: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((done) => land.push(done))),
    );
    act(() => root.render(<Probe slug="dijon" />));
    expect(seen.events).toEqual(COPY);
    act(() => forgetSchedules());
    // Her Events leave the screen at once.
    expect(seen).toMatchObject({ loading: true, events: null });
    await act(async () => land[0]!(new Response(JSON.stringify(EVENTS))));
    expect(seen.events).toBeNull();
    expect(localStorage.getItem('myclash:my-events')).toBeNull();
    expect(land).toHaveLength(2);
  });

  it('she left in another tab, whose word has not come yet: her late list is not kept', async () => {
    let land: (answer: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((done) => (land = done))),
    );
    act(() => root.render(<Probe slug="dijon" />));
    localStorage.setItem('myclash:departed', 'x');
    await act(async () => land(new Response(JSON.stringify(EVENTS))));
    expect(seen.events).toBeNull();
    expect(localStorage.getItem('myclash:my-events')).toBeNull();
  });

  it('renews a login over an hour old, then reads her Events', async () => {
    answering({
      '/api/v1/me/events': [{ status: 401 }, { status: 200, body: EVENTS }],
      '/api/v1/me': [{ status: 200, body: { type: 'claimed' } }],
    });
    act(() => root.render(<Probe slug="dijon" />));
    await settle();
    expect(seen).toMatchObject({ error: false, events: EVENTS });
    expect(calls).toEqual(['/api/v1/me/events', '/api/v1/me', '/api/v1/me/events']);
  });
});
