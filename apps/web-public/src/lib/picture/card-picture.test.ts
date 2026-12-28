// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePictures } from './card-picture';
import { bestWin, EVERY_CARD, facesIn, recapOf } from '../recap/recap.fixtures';

const reported = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureException: reported }));

/**
 * The browser's parts are doubles: jsdom draws nothing and has no font. Each double answers as the browser does, and
 * a test changes the one that it is about.
 */
const FACES = facesIn(recapOf([EVERY_CARD.points, bestWin()]));
/** The two stacks as the page gives them: `next/font` adds a look-alike to each. */
const STACKS: Record<string, string> = {
  '--font-display':
    "'Fraunces Subsets', fraunces, 'fraunces Fallback', 'Iowan Old Style', Georgia, serif",
  '--font-body': "'Geist Subsets', geist, 'geist Fallback', -apple-system, sans-serif",
};
const LOADED = ['"Fraunces Subsets"', 'fraunces', '"fraunces Fallback"', 'Geist Subsets', 'geist'];

const fonts = {
  load: vi.fn<(font: string, text: string) => Promise<object[]>>(),
  [Symbol.iterator]: () => LOADED.map((family) => ({ family }))[Symbol.iterator](),
};
const drawn: { font: string; text: string }[] = [];
const images: unknown[] = [];
let canvases: HTMLCanvasElement[];
/** The size of each canvas when its file is made. */
const sizes: string[] = [];
/** The photo's server: does it answer, and how? */
let photo: 'loads' | 'fails' | 'is silent' | 'taints';

function contextOf(canvas: HTMLCanvasElement) {
  const state: Record<string, unknown> = { font: '', canvas };
  return new Proxy(state, {
    get: (target, name: string) => {
      if (name === 'measureText') return (text: string) => ({ width: text.length * 10 });
      if (name === 'fillText')
        return (text: string) => drawn.push({ font: String(target['font']), text });
      if (name === 'drawImage')
        return (image: unknown) => {
          images.push(image);
          if (photo === 'taints') canvas.dataset['tainted'] = 'yes';
        };
      return name in target ? target[name] : () => undefined;
    },
  });
}

class PhotoDouble {
  crossOrigin: string | null = null;
  naturalWidth = 600;
  naturalHeight = 600;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_url: string) {
    asked.push({ url: _url, crossOrigin: this.crossOrigin });
    if (photo === 'loads' || photo === 'taints') queueMicrotask(() => this.onload?.());
    if (photo === 'fails') queueMicrotask(() => this.onerror?.());
  }
}
const asked: { url: string; crossOrigin: string | null }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  photo = 'loads';
  canvases = [];
  for (const list of [drawn, images, asked, sizes]) list.length = 0;
  reported.mockClear();
  fonts.load.mockReset().mockResolvedValue([{}]);
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  vi.stubGlobal('Image', PhotoDouble);
  for (const [name, value] of Object.entries(STACKS))
    document.documentElement.style.setProperty(name, value);
  document.documentElement.style.setProperty('--color-accent', 'the accent');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvases.push(this);
    return contextOf(this) as unknown as null;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    type,
  ) {
    sizes.push(`${this.width}x${this.height}`);
    if (this.dataset['tainted']) throw new DOMException('Tainted', 'SecurityError');
    done(new Blob(['picture'], { type }));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('style');
});

const make = (photoUrl: string | null = null, signal = new AbortController().signal) =>
  makePictures(
    {
      faces: FACES,
      nameOf: (at) => `lea-${at + 1}.png`,
      portrait: { photoUrl, initials: 'LF' },
    },
    signal,
  );
const wordsDrawn = () => drawn.map(({ text }) => text);

describe('the pictures of a recap', () => {
  it('are one PNG of 1080 by 1350 for each card, in order', async () => {
    const outcome = await make();
    if (!('files' in outcome)) throw new Error('no files');
    expect(outcome.files.map(({ name, type }) => [name, type])).toEqual([
      ['lea-1.png', 'image/png'],
      ['lea-2.png', 'image/png'],
      ['lea-3.png', 'image/png'],
    ]);
    expect(sizes).toEqual(['1080x1350', '1080x1350', '1080x1350']);
    expect(wordsDrawn()).toContain('Léa Fontaine');
  });

  it('say so when the phone gives no canvas, or no file', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await make()).toEqual({ failed: 'canvas' });
  });

  it('say so when the canvas gives no file', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(null));
    expect(await make()).toEqual({ failed: 'canvas' });
  });

  it('say so and report it when the canvas gives a fault', async () => {
    const fault = new Error('out of memory');
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {
      throw fault;
    });
    expect(await make()).toEqual({ failed: 'canvas', reported: true });
    expect(reported.mock.calls).toEqual([[fault]]);
  });

  it('say so and report it when a card cannot be drawn', async () => {
    const fault = new Error('no such font');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: () => {
        throw fault;
      },
    } as unknown as null);
    expect(await make()).toEqual({ failed: 'canvas', reported: true });
    expect(reported.mock.calls).toEqual([[fault]]);
  });

  it('give the memory of each canvas back once its file is made', async () => {
    photo = 'taints';
    await make('https://photos.example/lea.jpg');
    // Four: the photo's site refused the first cover, which was drawn again.
    expect(canvases.map(({ width }) => width)).toEqual([0, 0, 0, 0]);
  });
});

describe('the fonts', () => {
  it('are asked for with the words to draw, by their real names alone, before the first drawing', async () => {
    let drawnBefore = -1;
    fonts.load.mockImplementation(async () => {
      drawnBefore = Math.max(drawnBefore, drawn.length);
      return [{}];
    });
    await make();
    expect(drawnBefore).toBe(0);
    const asks = fonts.load.mock.calls;
    for (const [font] of asks) {
      expect(font).not.toMatch(/Fallback|Georgia|Iowan|apple/);
      expect(font).toMatch(/^\d+ \d+px "/);
    }
    const everyWord = asks.map(([, text]) => text).join(' ');
    for (const word of ['Léa Fontaine', '29', 'Points scored', 'MyClash', 'LF'])
      expect(everyWord).toContain(word);
  });

  it('are one stack: the face of the text, then the other one letter by letter, then the phone’s', async () => {
    await make();
    const fontOf = (text: string) => drawn.find((call) => call.text === text)?.font;
    expect(fontOf('29')).toMatch(
      /px "Fraunces Subsets", "fraunces", "Geist Subsets", "geist", system-ui, sans-serif$/,
    );
    expect(fontOf('Points scored')).toMatch(
      /px "Geist Subsets", "geist", "Fraunces Subsets", "fraunces", system-ui, sans-serif$/,
    );
  });

  it('that never come stop the pictures after five seconds', async () => {
    fonts.load.mockReturnValue(new Promise(() => undefined));
    const outcome = make();
    const settled = vi.fn();
    void outcome.then(settled);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith({ failed: 'fonts' });
    expect(drawn).toEqual([]);
  });

  it('that are refused stop them at once, whatever the photo does', async () => {
    fonts.load.mockRejectedValue(new DOMException('refused', 'NetworkError'));
    expect(await make()).toEqual({ failed: 'fonts' });
    photo = 'is silent';
    const settled = vi.fn();
    void make('https://photos.example/lea.jpg').then(settled);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledWith({ failed: 'fonts' });
    // The photo was asked for beside the fonts, not after them.
    expect(asked).toHaveLength(1);
  });

  it('stop them in a browser that cannot say which fonts it has', async () => {
    Object.defineProperty(document, 'fonts', { configurable: true, value: undefined });
    expect(await make()).toEqual({ failed: 'fonts' });
  });

  it.each(['fraunces', 'geist'])('stop them when %s is not there', async (family) => {
    fonts.load.mockImplementation(async (font) =>
      font.includes(`"${family}"`) && !font.includes(family === 'geist' ? 'fraunces' : 'geist')
        ? []
        : [{}],
    );
    expect(await make()).toEqual({ failed: 'fonts' });
    expect(drawn).toEqual([]);
  });

  it('stop them when the page names no family that it holds', async () => {
    document.documentElement.style.setProperty('--font-display', 'Georgia, serif');
    expect(await make()).toEqual({ failed: 'fonts' });
  });
});

describe('the photo', () => {
  const URL = 'https://photos.example/lea.jpg';

  it('is asked for so that its site can allow it, and is drawn', async () => {
    expect(await make(URL)).toHaveProperty('files.length', 3);
    expect(asked).toEqual([{ url: URL, crossOrigin: 'anonymous' }]);
    expect(images).toHaveLength(1);
    expect(wordsDrawn()).not.toContain('LF');
  });

  it('that does not load gives the initials', async () => {
    photo = 'fails';
    expect(await make(URL)).toHaveProperty('files.length', 3);
    expect(images).toEqual([]);
    expect(wordsDrawn()).toContain('LF');
  });

  it('that says nothing for five seconds gives the initials', async () => {
    photo = 'is silent';
    const outcome = make(URL);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await outcome).toHaveProperty('files.length', 3);
    expect(wordsDrawn()).toContain('LF');
  });

  it('that locks the canvas gives the initials, on a new one, and the file is made', async () => {
    photo = 'taints';
    expect(await make(URL)).toHaveProperty('files.length', 3);
    expect(images).toHaveLength(1);
    expect(wordsDrawn()).toContain('LF');
  });
});

describe('a page that is left', () => {
  it('makes no file', async () => {
    const leaving = new AbortController();
    leaving.abort();
    await expect(make(null, leaving.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(drawn).toEqual([]);
  });

  it('makes no other file once it is left', async () => {
    const leaving = new AbortController();
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => {
      leaving.abort();
      done(new Blob(['picture']));
    });
    await expect(make(null, leaving.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(canvases).toHaveLength(1);
    expect(reported).not.toHaveBeenCalled();
  });
});
