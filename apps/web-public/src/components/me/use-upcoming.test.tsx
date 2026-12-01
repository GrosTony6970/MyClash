// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUpcoming } from './hooks';

/**
 * "Next up" read loudly (rulings 1138, 1143). The answer is `{ items, partial }`. A failed read, a
 * lost connection or a body of another shape is `failed`, never "nothing next".
 */

type Answer = { status: number; body?: unknown };

let container: HTMLDivElement;
let root: Root;
let seen: ReturnType<typeof useUpcoming>;

function Probe() {
  seen = useUpcoming(3);
  return null;
}

/** `fetch` answering `/me/upcoming` from its list, in turn; the last answer repeats. */
function answering(list: Answer[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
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

const ITEM = { kind: 'fight', eventId: 'ev-a', scheduledAt: '2027-04-10T09:00:00Z' };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe('useUpcoming', () => {
  it('reads the items and whether an Event could not be read', async () => {
    answering([{ status: 200, body: { items: [ITEM], partial: true } }]);
    act(() => root.render(<Probe />));
    await settle();
    expect(seen).toMatchObject({ items: [ITEM], partial: true, failed: false });
  });

  it('reads a bare list as a failed read, not as her items', async () => {
    answering([{ status: 200, body: [ITEM] }]);
    act(() => root.render(<Probe />));
    await settle();
    expect(seen).toMatchObject({ items: null, failed: true });
  });

  it('says a failed read, and Try again reads it once more', async () => {
    answering([{ status: 500 }, { status: 200, body: { items: [], partial: false } }]);
    act(() => root.render(<Probe />));
    await settle();
    expect(seen).toMatchObject({ items: null, failed: true });

    act(() => seen.retry());
    expect(seen.failed).toBe(false);
    await settle();
    expect(seen).toMatchObject({ items: [], partial: false, failed: false });
  });

  it('says a lost connection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    act(() => root.render(<Probe />));
    await settle();
    expect(seen.failed).toBe(true);
  });
});
