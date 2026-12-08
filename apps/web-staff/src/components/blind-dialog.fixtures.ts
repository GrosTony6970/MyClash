/**
 * The bout screen's two hooks as `MatchView` builds them (slice 5; review pass 2, MINOR 4): the
 * blind entry (`useBlindOrders`) and the picker (`useFighterPicker`), handed `blind.open`, drawn
 * with their dialogs in a DOM (jsdom), in English. No opener is stubbed.
 */
import { act, createElement, Fragment, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useI18n } from '@myclash/next-i18n/client';
import { vi } from 'vitest';
import type { MatchInfo } from './MatchView';
import { BlindOrderDialog, BlindOrdersButton } from './BlindOrderDialog';
import { STEP_ARMS_MS } from '../hooks/use-step-guard';
import { WhoStartsDialog } from './WhoStartsDialog';
import { I18nProvider } from '../i18n/I18nProvider';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import { useBlindOrders, type BlindOrders } from '../hooks/useBlindOrders';
import { useDuelLost, type DuelLost } from '../hooks/useDuelLost';
import { useFighterPicker, type SwapPicker } from '../hooks/useFighterPicker';
import { useRoundPress } from '../hooks/usePadRounds';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const screen: {
  blind: BlindOrders | null;
  picker: SwapPicker | null;
  duelLost: DuelLost | null;
  /** The round press's writer, as "Start round N" presses it (`usePadRounds`). */
  roundPress: ReturnType<typeof useRoundPress> | null;
} = {
  blind: null,
  picker: null,
  duelLost: null,
  roundPress: null,
};
export const setError = vi.fn();
export const engine = { sendBehind: vi.fn() };
const SWAP_TAP = { current: null };
const noop = () => undefined;

function Screen({ match }: { match: MatchInfo }) {
  const { t } = useI18n();
  const blind = useBlindOrders({ match, syncEngine: engine, setError, t });
  const presses = { match, syncEngine: engine, pressed: noop, setError, t };
  const duelLost = useDuelLost({ ...presses, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG });
  const roundPress = useRoundPress(presses);
  const picker = useFighterPicker({
    match,
    syncEngine: engine,
    setError,
    t,
    onAnswered: noop,
    swapTap: SWAP_TAP,
    openOrders: blind.open,
    queueLoss: duelLost.queueLoss,
  });
  useLayoutEffect(() => {
    screen.blind = blind;
    screen.picker = picker;
    screen.duelLost = duelLost;
    screen.roundPress = roundPress;
  });
  return createElement(
    Fragment,
    null,
    createElement(BlindOrdersButton, { blind, match, scheduled: true }),
    createElement(WhoStartsDialog, { picker }),
    createElement(BlindOrderDialog, { blind }),
  );
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

/**
 * The page's clock (`performance.now()`), which the step guard reads: it stands still from the
 * first draw, and moves only with a hand's tap (`click`) or `later`, so a test says how long after
 * a step a tap comes. The time of day (`Date`) is another clock.
 */
let pageNow = 1_000_000;
let pageClock: { mockRestore: () => void } | null = null;
export const later = (ms: number) => {
  pageNow += ms;
};

/** Draws the screen of `match`, or draws it again with a new read of the bout. */
export async function draw(match: MatchInfo): Promise<void> {
  if (!host) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    pageClock = vi.spyOn(performance, 'now').mockImplementation(() => pageNow);
  }
  const page = createElement(I18nProvider, {
    locale: 'en',
    children: createElement(Screen, { match }),
  });
  await act(async () => root!.render(page));
  await settle();
}

/** The screen goes: a reload. The clocks `click` moved are the real ones again. */
export async function unmount(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  screen.blind = null;
  screen.picker = null;
  screen.duelLost = null;
  screen.roundPress = null;
  vi.useRealTimers();
  pageClock?.mockRestore();
  pageClock = null;
}

/** Lets the store's reads and writes land (fake-indexeddb answers on timers). */
export async function settle(ms = 30): Promise<void> {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

/** Waits for `ok` to hold, letting the store answer between two looks. */
export async function until(ok: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    if (ok()) return;
    await settle(20);
  }
  throw new Error(`never: ${what}`);
}

/** The dialog up (the last one drawn), or null. */
export const dialog = (): HTMLElement | null => {
  const all = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  return all[all.length - 1] ?? null;
};
export const dialogs = () => document.querySelectorAll('[role="dialog"]').length;
export const titleOf = () => dialog()?.querySelector('h2')?.textContent ?? null;

/** A button of the page by its words or its accessible name. */
export function button(name: string): HTMLButtonElement | null {
  return (
    [...document.querySelectorAll('button')].find(
      (one) => one.textContent === name || one.getAttribute('aria-label') === name,
    ) ?? null
  );
}

/**
 * A hand's tap: it comes `STEP_ARMS_MS` after the one before (the page's clock and `Date` move
 * on), so a step's button, which ignores a tap that soon after its step appears, takes it.
 */
export async function click(name: string): Promise<void> {
  const found = button(name);
  if (!found) throw new Error(`no button "${name}"`);
  later(STEP_ARMS_MS);
  vi.setSystemTime(Date.now() + STEP_ARMS_MS);
  await act(async () => found.click());
  await settle();
}

/** The member chosen at each line of the entry, in its order: `3 Chloé`. */
export function entryLines(): string[] {
  return [...(dialog()?.querySelectorAll('li') ?? [])].map((line) => {
    const select = line.querySelector('select')!;
    const number = select.getAttribute('aria-label')!.replace(/\D/g, '');
    return `${number} ${select.selectedOptions[0]?.textContent}`;
  });
}

/** Picks `teamSlotId` on the line of `number`, as a hand on the list does. */
export async function pickAt(number: number, teamSlotId: string): Promise<void> {
  const select = dialog()!.querySelector<HTMLSelectElement>(
    `select[aria-label="Who fights as number ${number}"]`,
  )!;
  await act(async () => {
    select.value = teamSlotId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** Whatever of `words` the dialog's markup holds: its text, every attribute, every value. */
export function leaksIn(words: readonly string[]): string[] {
  const html = dialog()?.outerHTML ?? '';
  return words.filter((word) => html.includes(word));
}
