// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSharePress } from './use-share-press';

/**
 * A share window that never answers: some versions of Safari on an iPhone do that. The button works again when the
 * person comes back to the page. How long a message stays is held by `ShareButton.test.tsx`.
 */

type Outcome = 'saved' | 'failed';
const SHOWS_MS = { saved: 2000, failed: 6000 };

let root: Root;
let seen: ReturnType<typeof useSharePress<Outcome>>;

function Probe() {
  seen = useSharePress<Outcome>(SHOWS_MS);
  return null;
}

/** A window that answers when the test says so. */
function shareWindow() {
  let answer!: (outcome: Outcome) => void;
  const opened = vi.fn(() => new Promise<Outcome>((resolve) => (answer = resolve)));
  return { opened, answers: (outcome: Outcome) => act(async () => answer(outcome)) };
}
const press = (opened: () => Promise<Outcome>) => act(async () => void seen.press(opened));

function pageIs(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(document, 'visibilityState');
});

it('opens a second window once the person left the page and came back', async () => {
  const [silent, second] = [shareWindow(), shareWindow()];
  await press(silent.opened);
  pageIs('hidden');
  await press(second.opened);
  expect(second.opened).not.toHaveBeenCalled();
  pageIs('visible');
  await press(second.opened);
  expect(second.opened).toHaveBeenCalledTimes(1);
});

it('opens none for a focus alone: on a computer the page has it back under the open window', async () => {
  const [open, second] = [shareWindow(), shareWindow()];
  await press(open.opened);
  act(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
  });
  await press(second.opened);
  expect(second.opened).not.toHaveBeenCalled();
});

it('says nothing of a window that answers after a newer one opened, which still holds the button', async () => {
  const [late, newer, third] = [shareWindow(), shareWindow(), shareWindow()];
  await press(late.opened);
  pageIs('hidden');
  pageIs('visible');
  await press(newer.opened);
  await late.answers('failed');
  expect(seen.outcome).toBeNull();
  await press(third.opened);
  expect(third.opened).not.toHaveBeenCalled();
  await newer.answers('saved');
  expect(seen.outcome).toBe('saved');
});

it('still says what a late window did when no other one opened', async () => {
  const late = shareWindow();
  await press(late.opened);
  pageIs('hidden');
  pageIs('visible');
  await late.answers('saved');
  expect(seen.outcome).toBe('saved');
});
