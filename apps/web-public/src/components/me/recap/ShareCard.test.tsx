// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShareCard } from './ShareCard';

/** Which card a press sends: the one in view when the finger came down, and never one of an earlier press. */

const share = vi.hoisted(() => vi.fn(async (_file: File) => 'shared' as const));
vi.mock('@/lib/picture/share-picture', () => ({
  browserDoors: () => ({}),
  sharesPictures: () => true,
  SAYS_FOR_MS: {},
  sharePicture: share,
}));

const FILES = [0, 1, 2].map((card) => new File([''], `card-${card}`));
let root: Root;
let container: HTMLElement;
let inView: number;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  share.mockClear();
  inView = 1;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(<ShareCard files={FILES} inView={() => inView} say={(key) => key} />));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** React reads "leave" from `pointerout`. `buttons`: 1 while the button of a mouse is down. */
const pointer = (type: string, buttons = 0) =>
  act(
    () =>
      void container
        .querySelector('button')!
        .dispatchEvent(new PointerEvent(type, { bubbles: true, buttons })),
  );
/** `detail` is 0 for a key, and 1 for a finger, a mouse, and the tap of some screen readers. */
const click = (detail = 1) =>
  act(
    async () =>
      void container
        .querySelector('button')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, detail })),
  );
const sent = () => share.mock.calls.map(([file]) => file.name);

it('sends the card of a finger, which leaves the button before the click comes', async () => {
  pointer('pointerdown', 1);
  inView = 2;
  pointer('pointerup');
  pointer('pointerout');
  await click();
  expect(sent()).toEqual(['card-1']);
});

it.each([
  ['was cancelled', () => pointer('pointercancel')],
  ['left the button while it was down', () => pointer('pointerout', 1)],
])('forgets the card of a press that %s', async (_, ended) => {
  pointer('pointerdown', 1);
  ended();
  inView = 2;
  await click();
  expect(sent()).toEqual(['card-2']);
});

it.each([0, 1])('forgets the card once it is sent (detail %i)', async (detail) => {
  pointer('pointerdown', 1);
  await click(detail);
  inView = 2;
  await click();
  expect(sent()).toEqual(['card-1', 'card-2']);
});
