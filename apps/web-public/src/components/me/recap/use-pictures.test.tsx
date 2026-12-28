// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CardFace } from '@/lib/picture/card-face';
import type { PictureOrder, PictureOutcome } from '@/lib/picture/card-picture';
import { usePictures } from './use-pictures';

/** What the page holds of the pictures, and what it gives back when it is left. Their drawing is `card-picture.test.ts`. */

const drawing = vi.hoisted(() => ({
  makePictures: vi.fn<(order: PictureOrder, signal: AbortSignal) => Promise<PictureOutcome>>(),
}));
vi.mock('@/lib/picture/card-picture', () => drawing);
const reported = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureException: reported }));

const FACES: CardFace[] = [];
const LEA = { givenName: 'Léa', familyName: 'Fontaine', club: null, photoUrl: '/lea.jpg' };
const FILES = [new File(['1'], '1.png'), new File(['2'], '2.png')];

let root: Root;
let seen: ReturnType<typeof usePictures>;
let answer: (made: PictureOutcome) => void;
const made = vi.fn((file: File) => `blob:${file.name}`);
const givenBack = vi.fn();

function Probe({ faces }: { faces: CardFace[] }) {
  seen = usePictures(faces, LEA);
  drawn.push(seen.pictures);
  return null;
}
/** What the page held at each render. */
const drawn: ReturnType<typeof usePictures>['pictures'][] = [];
const draw = (faces = FACES) => act(() => root.render(<Probe faces={faces} />));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  made.mockClear();
  reported.mockClear();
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
  const [{ faces, portrait, nameOf }] = drawing.makePictures.mock.calls[0]!;
  expect([faces, portrait]).toEqual([FACES, { photoUrl: '/lea.jpg', initials: 'LF' }]);
  expect([nameOf(0), nameOf(1)]).toEqual(['myclash-recap-1.png', 'myclash-recap-2.png']);
  await act(async () => answer({ files: FILES }));
  expect(seen.pictures).toEqual({ files: FILES, urls: ['blob:1.png', 'blob:2.png'] });
  expect(givenBack).not.toHaveBeenCalled();
});

it('stop, and give each address back, when the page is left', async () => {
  draw();
  await act(async () => answer({ files: FILES }));
  act(() => root.render(null));
  expect(drawing.makePictures.mock.calls[0]![1].aborted).toBe(true);
  expect(givenBack.mock.calls).toEqual([['blob:1.png'], ['blob:2.png']]);
});

it('get no address when the page is left just before they come', async () => {
  draw();
  act(() => root.render(null));
  await act(async () => answer({ files: FILES }));
  expect(made).not.toHaveBeenCalled();
});

it('are gone at once when the faces change: the addresses of the old ones show nothing any more', async () => {
  draw();
  await act(async () => answer({ files: FILES }));
  drawn.length = 0;
  // The other language, in the page's header.
  draw([]);
  expect(givenBack).toHaveBeenCalledTimes(2);
  expect(drawn).toEqual(drawn.map(() => null));
  await act(async () => answer({ files: [FILES[1]!] }));
  expect(seen.pictures).toEqual({ files: [FILES[1]], urls: ['blob:2.png'] });
});

it('are a failure, and reported, when the drawing breaks', async () => {
  const fault = new Error('no token');
  drawing.makePictures.mockRejectedValue(fault);
  draw();
  await act(async () => undefined);
  expect(seen.pictures).toEqual({ failed: 'canvas' });
  expect(reported.mock.calls).toEqual([[fault]]);
});

it('are no failure when the page is left', async () => {
  drawing.makePictures.mockImplementation(
    (_order, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  );
  draw();
  await act(async () => root.render(null));
  expect(reported).not.toHaveBeenCalled();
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
