// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CardFace } from '@/lib/recap/card-face';
import type { PictureOutcome } from '@/lib/recap/card-picture';
import { usePictures } from './use-pictures';

/** What the page holds of the pictures, and what it gives back when it is left. Their drawing is `card-picture.test.ts`. */

const drawing = vi.hoisted(() => ({
  makePictures:
    vi.fn<
      (
        faces: unknown,
        photo: string | null,
        initials: string,
        signal: AbortSignal,
      ) => Promise<PictureOutcome>
    >(),
}));
vi.mock('@/lib/recap/card-picture', () => drawing);

const FACES: CardFace[] = [];
const LEA = { givenName: 'Léa', familyName: 'Fontaine', club: null, photoUrl: '/lea.jpg' };
const FILES = [new File(['1'], '1.png'), new File(['2'], '2.png')];

let root: Root;
let seen: ReturnType<typeof usePictures>;
let answer: (made: PictureOutcome) => void;
const made = vi.fn((file: File) => `blob:${file.name}`);
const givenBack = vi.fn();

function Probe() {
  seen = usePictures(FACES, LEA);
  return null;
}
const draw = () => act(() => root.render(<Probe />));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  made.mockClear();
  givenBack.mockClear();
  Object.assign(URL, { createObjectURL: made, revokeObjectURL: givenBack });
  drawing.makePictures.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

it('are drawn with the photo and the initials of the person, and have an address each', async () => {
  draw();
  expect(seen.pictures).toBeNull();
  expect(drawing.makePictures.mock.calls[0]!.slice(0, 3)).toEqual([FACES, '/lea.jpg', 'LF']);
  await act(async () => answer({ files: FILES }));
  expect(seen.pictures).toEqual({ files: FILES, urls: ['blob:1.png', 'blob:2.png'] });
  expect(givenBack).not.toHaveBeenCalled();
});

it('stop, and give each address back, when the page is left', async () => {
  draw();
  await act(async () => answer({ files: FILES }));
  act(() => root.render(null));
  expect(drawing.makePictures.mock.calls[0]![3].aborted).toBe(true);
  expect(givenBack.mock.calls).toEqual([['blob:1.png'], ['blob:2.png']]);
});

it('get no address when the page is left just before they come', async () => {
  draw();
  act(() => root.render(null));
  await act(async () => answer({ files: FILES }));
  expect(made).not.toHaveBeenCalled();
});

it('are drawn again when she asks after a failure', async () => {
  draw();
  await act(async () => answer({ failed: 'canvas' }));
  expect(seen.pictures).toEqual({ failed: 'canvas' });
  act(() => seen.drawAgain());
  expect(seen.pictures).toBeNull();
  await act(async () => answer({ files: FILES }));
  expect(seen.pictures).toHaveProperty('files', FILES);
});
