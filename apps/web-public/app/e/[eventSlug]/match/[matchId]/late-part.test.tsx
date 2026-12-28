// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FinishedBoutProps } from './finished-bout';
import { LatePart } from './late-part';

/**
 * The file of the late part does not come: nothing is drawn in its place, the fault is reported, and the next
 * page that opens asks again. The page around it is `tests/a11y/bout-replay-live.spec.ts`.
 */
const reported = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureException: reported }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
/** Opens the page's late part, and waits until `came` holds. */
async function open(came: () => void) {
  root = createRoot(host);
  await act(async () => root.render(<LatePart {...({} as FinishedBoutProps)} />));
  await act(async () => void (await vi.waitFor(came)));
}

it('draws nothing and reports it once; the next opening asks again, and has the part', async () => {
  vi.doMock('./finished-bout', () => {
    throw new Error('Failed to load chunk');
  });
  await open(() => expect(reported).toHaveBeenCalledTimes(1));
  expect(host.innerHTML).toBe('');
  expect(reported.mock.calls[0]![0]).toBeInstanceOf(Error);

  // The same page, drawn again: it does not flicker, and does not ask at each draw.
  await act(async () => root.render(<LatePart {...({} as FinishedBoutProps)} />));
  expect(reported).toHaveBeenCalledTimes(1);
  act(() => root.unmount());

  vi.doMock('./finished-bout', () => ({ FinishedBout: () => 'Play' }));
  await open(() => expect(host.innerHTML).toBe('Play'));
  expect(reported).toHaveBeenCalledTimes(1);
});
