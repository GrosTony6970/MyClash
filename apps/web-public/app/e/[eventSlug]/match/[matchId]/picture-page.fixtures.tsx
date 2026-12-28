import { act } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { PictureOrder, PictureOutcome } from '../../../../../src/lib/picture/card-picture';
import { button, page } from './replay-page.fixtures';

/**
 * The picture's button on the real page, for its tests. The drawing is a double, and a test says when a file comes. Each
 * test file mocks `card-picture` with `drawing`, and the network itself.
 */
export const drawing = {
  makePictures: vi.fn<(order: PictureOrder, signal: AbortSignal) => Promise<PictureOutcome>>(),
};

/** Each file that was asked for: what it shows, and its answer. */
interface Asked {
  alt: string;
  name: string;
  signal: AbortSignal;
  comes: (outcome?: PictureOutcome) => Promise<void>;
  file: File;
}
export const asked: Asked[] = [];

/** The phone's share window. */
export const shared = vi.fn(async (_data: { files: File[] }) => undefined);
export const browserShares = (has: boolean) =>
  Object.defineProperties(navigator, {
    canShare: { configurable: true, value: has ? () => true : undefined },
    share: { configurable: true, value: has ? shared : undefined },
  });

beforeEach(() => {
  asked.length = 0;
  shared.mockClear();
  browserShares(true);
  drawing.makePictures.mockReset().mockImplementation(
    ({ faces, nameOf }, signal) =>
      new Promise((resolve) => {
        const file = new File([faces[0]!.alt], nameOf(0), { type: 'image/png' });
        const comes = (outcome: PictureOutcome = { files: [file] }) =>
          act(async () => resolve(outcome));
        asked.push({ alt: faces[0]!.alt, name: file.name, signal, comes, file });
      }),
  );
});
afterEach(() => {
  browserShares(false);
});

export const SHARE = 'Share the picture';
/** The button as somebody sees it: one that only keeps its place is not there. */
export const seen = (name: string) => {
  const one = button(name);
  return one && !one.classList.contains('invisible') ? one : undefined;
};
/** What stands in Play's row, in order. */
export const row = () =>
  [...page().querySelectorAll('button')]
    .map((one) => one.textContent ?? '')
    .filter((name) => /^(?:Play|Pause|Back to the|Share the|Save|Picture)/u.test(name))
    .filter((name) => seen(name));

export const LIVE = { status: 'running', winner_registration_id: null, end_reason: null };
