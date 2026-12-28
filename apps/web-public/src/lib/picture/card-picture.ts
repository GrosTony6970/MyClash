/**
 * Cards as files, made on the phone (ruling 1905): what stands on the page is what is sent. The inks and
 * the fonts are the tokens of the root of the page, not those of the personal space, whose accent is blue.
 *
 * A picture drawn before its fonts are there comes out in another face, and nothing says so afterwards. So the fonts
 * are asked for first, and without them there is no picture.
 */
import * as Sentry from '@sentry/nextjs';
import type { CardFace } from './card-face';
import { CARD_HEIGHT, CARD_WIDTH, drawCard, GROUND_INKS, type CardInks } from './draw-card';

export type PictureOutcome =
  | { files: File[] }
  | {
      failed: 'fonts' | 'canvas';
      /** A fault of the drawing: it is sent to Sentry already, and nobody sends it twice. */
      reported?: true;
    };

export interface PictureOrder {
  faces: CardFace[];
  /** The name of the file of each face, by its place. */
  nameOf: (at: number) => string;
  /** For a face that has one: the photo's address, and the initials that stand there without it. */
  portrait?: { photoUrl: string | null; initials: string };
}

/** For all the fonts together, and for the photo. */
const LONGEST_WAIT_MS = 5_000;

/** Null when the answer takes too long. */
async function inTime<Answer>(work: Promise<Answer>): Promise<Answer | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LONGEST_WAIT_MS);
  });
  try {
    return await Promise.race([work, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

const tokenOf = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const inksOfPage = (): CardInks => ({
  accent: tokenOf('--color-accent'),
  accentForeground: tokenOf('--color-accent-foreground'),
  foreground: tokenOf('--color-foreground'),
  background: tokenOf('--color-background'),
  gold: tokenOf('--color-gold'),
});

/** What stands in a card's place before its picture is there. */
export const groundColourOf = ({ ground }: CardFace) => inksOfPage()[GROUND_INKS[ground].fill];

const plain = (family: string) => family.trim().replace(/^["']|["']$/g, '');

/**
 * The families of a font token that the page brings itself. The others are left out: a phone's own serif (Georgia)
 * holds Cyrillic, and would take a name before Geist does; and `next/font` adds a look-alike, "… Fallback", that is
 * there before the real one.
 */
function familiesOf(token: string): string[] {
  const brought = new Set([...document.fonts].map(({ family }) => plain(family)));
  return tokenOf(token)
    .split(',')
    .map(plain)
    .filter((family) => brought.has(family) && !family.endsWith('Fallback'))
    .map((family) => `"${family}"`);
}

/**
 * Loads the files that hold the letters of these words. One size and one weight are enough: a variable file holds them
 * all. False when a family has no file for them, or when one was refused.
 */
async function loadFonts(families: string[], words: string): Promise<boolean> {
  if (families.length === 0) return false;
  try {
    return (await document.fonts.load(`700 100px ${families.join(', ')}`, words)).length > 0;
  } catch {
    return false;
  }
}

/** Null when there is none to draw: the initials stand there. */
function loadPhoto(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const photo = new Image();
    // Without it, a photo of another site locks the canvas: its picture can no longer be read back.
    photo.crossOrigin = 'anonymous';
    photo.onload = () => resolve(photo.naturalWidth > 0 ? photo : null);
    photo.onerror = () => resolve(null);
    photo.src = url;
  });
}

type Drawing = { inks: CardInks; fonts: { display: string; body: string }; initials: string };

/** Null when the phone gives no canvas or no file. */
async function drawPicture(
  face: CardFace,
  photo: HTMLImageElement | null,
  drawing: Drawing,
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawCard(ctx, face, drawing.inks, drawing.fonts, photo ?? drawing.initials);
  try {
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch (error) {
    // The photo's site refused after all, and the canvas is locked: a new one, with the initials.
    if (photo && (error as Error).name === 'SecurityError') return drawPicture(face, null, drawing);
    throw error;
  } finally {
    // A phone keeps the 6 MB of a canvas for a while after the page let go of it.
    canvas.width = 0;
  }
}

/** Every card or none. A fault of the drawing is reported here, with its own words. */
async function drawFaces(
  { faces, nameOf }: PictureOrder,
  photo: HTMLImageElement | null,
  drawing: Drawing,
  signal: AbortSignal,
): Promise<PictureOutcome> {
  const files: File[] = [];
  for (const [at, face] of faces.entries()) {
    let picture: Blob | null;
    try {
      picture = await drawPicture(face, face.portrait ? photo : null, drawing);
    } catch (error) {
      Sentry.captureException(error);
      signal.throwIfAborted();
      return { failed: 'canvas', reported: true };
    }
    signal.throwIfAborted();
    if (!picture) return { failed: 'canvas' };
    files.push(new File([picture], nameOf(at), { type: 'image/png' }));
  }
  return { files };
}

/**
 * A file for each face, in order. `failed` says what the phone did not give; a photo that does not come is no failure.
 * When `signal` is aborted no file is made, and the promise rejects with the signal's reason.
 */
export async function makePictures(
  order: PictureOrder,
  signal: AbortSignal,
): Promise<PictureOutcome> {
  const { photoUrl, initials } = order.portrait ?? { photoUrl: null, initials: '' };
  // An old browser that cannot say which fonts it has.
  if (!document.fonts) return { failed: 'fonts' };
  const [display, body] = [familiesOf('--font-display'), familiesOf('--font-body')];
  const words = [...order.faces.map(({ alt }) => alt), initials].join(' ');
  // Asked for beside the fonts, and waited for after them: a font that is refused is said at once.
  const portrait = photoUrl ? inTime(loadPhoto(photoUrl)) : null;
  const loaded = await inTime(Promise.all([loadFonts(display, words), loadFonts(body, words)]));
  signal.throwIfAborted();
  if (!loaded?.every(Boolean)) return { failed: 'fonts' };
  const photo = await portrait;
  signal.throwIfAborted();

  const phone = ['system-ui', 'sans-serif'];
  // The browser takes each letter from the first family that holds it, so a Cyrillic name is whole.
  const fonts = {
    display: [...display, ...body, ...phone].join(', '),
    body: [...body, ...display, ...phone].join(', '),
  };
  return drawFaces(order, photo, { inks: inksOfPage(), fonts, initials }, signal);
}
