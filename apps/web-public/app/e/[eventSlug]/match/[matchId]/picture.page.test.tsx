// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asked, browserShares, LIVE, row, seen, SHARE, shared } from './picture-page.fixtures';
import {
  BEAT,
  HITS,
  SUMMARY,
  board,
  button,
  click,
  open,
  page,
  play,
  redraw,
  wait,
} from './replay-page.fixtures';

/**
 * The button of the bout's picture on the real page (rulings 1952, 1953, 1958, 1963; the design's tests 12 and 13).
 * What the picture says is `bout-face.test.ts`; a bout that changes meanwhile is `picture.races.test.tsx`.
 */
vi.mock(
  '../../../../../src/lib/picture/card-picture',
  async () => (await import('./picture-page.fixtures')).drawing,
);
const saved = vi.hoisted(() => vi.fn());
vi.mock('../../../../../src/lib/save-file', () => ({ saveFile: saved }));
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

const GIVEN_UP = { end_reason: 'forfeit', started_at: '2026-12-26T10:00:00Z' };
const rowOf = () => page().querySelector('[data-testid="bout-buttons"]');

beforeEach(() => {
  saved.mockClear();
  reported.mockClear();
});

describe('the button', () => {
  it('is disabled until the file is there, then shares that very file and nothing else', async () => {
    await open();
    expect(asked.map(({ alt, name }) => [alt, name])).toEqual([
      [
        'Léa Fontaine. Marc Petit. From 0–2 down to 3–2. Bracket, Open des Deux Rives. MyClash',
        'myclash-bout.png',
      ],
    ]);
    expect(seen(SHARE)!.disabled).toBe(true);
    await asked[0]!.comes();
    expect(seen(SHARE)!.disabled).toBe(false);
    await click(seen(SHARE)!);
    expect(shared.mock.calls).toEqual([[{ files: [asked[0]!.file] }]]);
    expect(saved).not.toHaveBeenCalled();
    expect(row()).toEqual(['Play', SHARE]);
  });

  it('says "Save" where the browser shares no file, and what became of it', async () => {
    browserShares(false);
    await open();
    await asked[0]!.comes();
    const said = () =>
      [...page().querySelectorAll('[role="status"]')].map((one) => one.textContent).join('');
    await click(seen('Save the picture')!);
    expect(saved.mock.calls).toEqual([[asked[0]!.file]]);
    expect([row(), said()]).toEqual([['Play', 'Saved'], 'Saved']);
    await wait(2_000);
    expect([row(), said()]).toEqual([['Play', 'Save the picture'], '']);
    saved.mockImplementationOnce(() => {
      throw new Error('full');
    });
    await click(seen('Save the picture')!);
    expect([row(), said()]).toEqual([['Play', 'Picture not saved'], 'Picture not saved']);
  });

  it('has its words in French', async () => {
    await open({}, HITS, SUMMARY, 'fr');
    await asked[0]!.comes();
    expect(seen('Partager l’image')).toBeDefined();
    expect(asked[0]!.alt).toContain('Remontée de 0–2 à 3–2. Tableau, Open des Deux Rives');
  });

  it('goes away, and Play stays, when the picture cannot be made; the failure is reported', async () => {
    await open();
    await asked[0]!.comes({ failed: 'fonts' });
    expect(row()).toEqual(['Play']);
    expect(reported.mock.calls.map(([error]) => String(error))).toEqual([
      'Error: The picture of a bout was not made: fonts',
    ]);
    await play();
    await click(button('Pause')!);
    expect(row()).toEqual(['Play', 'Back to the result']);
  });
});

describe('its place, beside Play', () => {
  it('is the way back’s while a replay stands still, and its own otherwise', async () => {
    await open();
    await asked[0]!.comes();
    await play();
    expect(row()).toEqual(['Pause', SHARE]);
    await wait(BEAT);
    await click(seen(SHARE)!);
    expect(shared).toHaveBeenCalledTimes(1);
    expect(row()).toEqual(['Pause', SHARE]);
    await click(button('Pause')!);
    expect(row()).toEqual(['Play', 'Back to the result']);
    await click(seen('Back to the result')!);
    expect(row()).toEqual(['Play', SHARE]);
    expect(seen(SHARE)!.disabled).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it('is alone for a bout that cannot play: given up after its Start', async () => {
    await open(GIVEN_UP);
    await asked[0]!.comes();
    expect(row()).toEqual([SHARE]);
    expect(button('Back to the result')).toBeUndefined();
    expect(asked[0]!.alt).toContain('Marc Petit. 3–2. Bracket');
  });

  it('has nothing in it for a bout with no picture, but the way back', async () => {
    // The page prints "Fighter 2" for a name that it could not read, and the picture never does.
    await open({}, HITS, { ...SUMMARY, blueName: '' });
    expect(page().textContent).toContain('Fighter 2');
    expect(row()).toEqual(['Play']);
    await play();
    await click(button('Pause')!);
    expect(row()).toEqual(['Play', 'Back to the result']);
    expect(asked).toEqual([]);
  });

  it.each([
    ['a hidden bout', { hiddenFromPublic: true }],
    ['a bout in play', LIVE],
    ['a double loss', { end_reason: 'max_doubles', winner_registration_id: null }],
    ['a bout nobody fought', { end_reason: 'forfeit', started_at: null }],
    ['a bout given up at 0–0', { ...GIVEN_UP, red_score: 0, blue_score: 0 }],
  ])('is not there for %s, and leaves no row', async (_, over) => {
    await open(over);
    expect(button(SHARE)).toBeUndefined();
    expect(rowOf()).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('the keyboard', () => {
  const hide = async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    state.mockRestore();
  };

  it('goes to Play when a share window hides the page, and the button leaves its place', async () => {
    await open();
    await asked[0]!.comes();
    await play();
    seen(SHARE)!.focus();
    await click(seen(SHARE)!);
    expect(document.activeElement).toBe(button(SHARE));
    await hide();
    expect(row()).toEqual(['Play', 'Back to the result']);
    expect(document.activeElement).toBe(button('Play'));
  });

  it('stays where it is when it was elsewhere', async () => {
    await open();
    await asked[0]!.comes();
    await play();
    const other = page().querySelector<HTMLElement>('main')!;
    other.focus();
    expect(document.activeElement).toBe(other);
    await hide();
    expect(document.activeElement).toBe(other);
  });
});

describe('the making of the file', () => {
  it('is never during a replay: one under way is stopped, and comes at its end', async () => {
    await open();
    await play();
    expect(asked[0]!.signal.aborted).toBe(true);
    await asked[0]!.comes();
    await wait(BEAT * 5);
    expect([board(), asked.length, seen(SHARE)!.disabled]).toEqual(['3–2', 1, true]);
    await wait(BEAT);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(asked).toHaveLength(2);
    await asked[1]!.comes();
    expect(seen(SHARE)!.disabled).toBe(false);
  });

  it('stops when the page is left, and that is no failure', async () => {
    await open();
    await redraw(null);
    expect(asked[0]!.signal.aborted).toBe(true);
    await asked[0]!.comes({ failed: 'canvas' });
    expect(reported).not.toHaveBeenCalled();
  });
});

describe('another language', () => {
  const PARTAGER = 'Partager l’image';

  it('in the middle of the making, or later: never the picture of the old one', async () => {
    await open();
    await redraw('fr');
    expect(asked.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    await asked[0]!.comes();
    expect(seen(PARTAGER)!.disabled).toBe(true);
    await asked[1]!.comes();
    expect(seen(PARTAGER)!.disabled).toBe(false);
    expect(asked[1]!.alt).toContain('Remontée de 0–2 à 3–2');
    await redraw('en');
    expect(seen(SHARE)!.disabled).toBe(true);
    await asked[2]!.comes();
    await click(seen(SHARE)!);
    expect(shared.mock.calls).toEqual([[{ files: [asked[2]!.file] }]]);
    expect(asked[2]!.alt).toContain('From 0–2 down to 3–2');
  });

  it('during a replay: it goes on, and the picture is made at its end', async () => {
    await open();
    await asked[0]!.comes();
    await play();
    await wait(BEAT * 2);
    await redraw('fr');
    expect([board(), !!button('Pause'), asked.length]).toEqual(['1–2', true, 1]);
    expect(seen(PARTAGER)!.disabled).toBe(true);
    await wait(BEAT * 2);
    expect([board(), asked.length]).toEqual(['2–2', 1]);
    await wait(BEAT * 2);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(asked).toHaveLength(2);
    expect(asked[1]!.alt).toContain('Remontée');
    await asked[1]!.comes();
    expect(seen(PARTAGER)!.disabled).toBe(false);
  });
});
