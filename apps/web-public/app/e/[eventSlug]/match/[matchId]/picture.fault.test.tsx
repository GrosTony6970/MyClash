// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { button, open } from './replay-page.fixtures';

/**
 * A picture that cannot be made is reported once, whoever saw it first: here the tools that draw are the real ones, and
 * the browser's fonts and canvas are doubles.
 */
const reported = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureException: reported }));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

const loadFont = vi.fn<() => Promise<object[]>>();
const canvas = (context: object | null) =>
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null);

beforeEach(() => {
  reported.mockClear();
  loadFont.mockReset().mockResolvedValue([{}]);
  const families = ['fraunces', 'geist'].map((family) => ({ family }));
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: loadFont, [Symbol.iterator]: () => families[Symbol.iterator]() },
  });
  document.documentElement.style.setProperty('--font-display', 'fraunces');
  document.documentElement.style.setProperty('--font-body', 'geist');
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(document, 'fonts', { configurable: true, value: undefined });
  document.documentElement.removeAttribute('style');
});

it('a fault of the drawing is reported once, as itself', async () => {
  const fault = new Error('no such font');
  canvas({
    fillRect: () => {
      throw fault;
    },
  });
  await open();
  expect(button('Save the picture')).toBeUndefined();
  expect(button('Play')).toBeDefined();
  expect(reported.mock.calls).toEqual([[fault]]);
});

it.each([
  ['a phone that gives no canvas', () => canvas(null), 'canvas'],
  ['a font that is refused', () => loadFont.mockRejectedValue(new Error('refused')), 'fonts'],
])('%s is reported once, and says what was missing', async (_, breaks, missing) => {
  breaks();
  await open();
  expect(button('Save the picture')).toBeUndefined();
  expect(reported.mock.calls.map(([error]) => String(error))).toEqual([
    `Error: The picture of a bout was not made: ${missing}`,
  ]);
});
