'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SuggestConfig } from '@myclash/types';
import { DAY_HOURS_NOT_EMPTY_CODE } from '@myclash/types/day-hours';
import { mutateSchedule, ScheduleMutationError } from './schedule-mutations';
import { widestHours } from './sheet-rows';
import { createSheetSaver, type SheetSaver } from './sheet-saver';

/** How long the sheet waits after the last keystroke before it saves. */
const SHEET_SAVE_DELAY_MS = 500;

const isHoursRefusal = (err: unknown): boolean =>
  err instanceof ScheduleMutationError &&
  err.failure.kind === 'http' &&
  err.failure.code === DAY_HOURS_NOT_EMPTY_CODE;

/** What a promise was refused with, or null. */
const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => null,
    (reason: unknown) => reason,
  );

interface StoredSheetArgs {
  url: string;
  /** The sheet as it was read. */
  loaded: SuggestConfig | null;
  onSaved: (() => void) | undefined;
  /** After each save: why it was refused, or null. */
  onSettled: (err: unknown) => void;
}

/**
 * The planner's sheet as the server has it, and the one way to change it.
 *
 * Hours that would leave something outside are refused (ruling 1876), and a refusal is of the whole sheet.
 * So the rest is saved with hours that hold the old ones and the new (`widestHours`), and the refused sheet
 * is sent again by the next `flush`.
 *
 * THE RACE, named: a sheet typed while an older one is on its way. The older one refused is not kept: the
 * newer one holds the same boxes, and sent after it the older one would put the old numbers back.
 */
export function useStoredSheet({ url, loaded, onSaved, onSettled }: StoredSheetArgs) {
  const [lastSaved, setLastSaved] = useState<SuggestConfig | null>(null);
  // Read by a save that starts before the next render, and by a caller that waited for one.
  const saved = useRef<SuggestConfig | null>(null);
  const latest = useRef<SuggestConfig | null>(null);
  const unsaved = useRef<{ sheet: SuggestConfig; reason: unknown } | null>(null);

  async function put(sheet: SuggestConfig): Promise<void> {
    await mutateSchedule(url, { method: 'PUT', body: sheet });
    saved.current = sheet;
    setLastSaved(sheet);
    onSaved?.();
  }
  async function write(sheet: SuggestConfig): Promise<void> {
    const reason = await failureOf(put(sheet));
    if (reason !== null && latest.current === sheet) unsaved.current = { sheet, reason };
    onSettled(reason);
    const before = saved.current ?? loaded;
    if (isHoursRefusal(reason) && before) await put({ ...sheet, ...widestHours(before, sheet) });
  }
  const saver = useSheetSaver(write, onSettled);

  function schedule(sheet: SuggestConfig): void {
    latest.current = sheet;
    unsaved.current = null;
    saver.schedule(sheet);
  }

  async function flush(): Promise<void> {
    if (unsaved.current) schedule(unsaved.current.sheet);
    await saver.flush();
  }

  /** Saves this sheet now; answers what it was refused with, or null. */
  async function save(sheet: SuggestConfig): Promise<unknown> {
    schedule(sheet);
    await saver.flush();
    return unsaved.current?.reason ?? null;
  }

  const isStored = (sheet: SuggestConfig): boolean => saved.current === sheet;

  return { stored: lastSaved ?? loaded, schedule, flush, save, isStored };
}

/**
 * One saver per mounted schedule page, built on the first edit rather than while
 * rendering. It outlives the render that built it, so it reaches `write` and
 * `onError` through a ref that every render refreshes.
 */
function useSheetSaver(
  write: (sheet: SuggestConfig) => Promise<void>,
  onError: (err: unknown) => void,
): { schedule: (sheet: SuggestConfig) => void; flush: () => Promise<void> } {
  const io = useRef({ write, onError });
  // eslint-disable-next-line react-hooks/refs -- render-time mirror: the saver outlives this render and must reach the latest closures
  io.current = { write, onError };
  const saverRef = useRef<SheetSaver<SuggestConfig> | null>(null);

  const schedule = useCallback((sheet: SuggestConfig) => {
    saverRef.current ??= createSheetSaver<SuggestConfig>({
      delayMs: SHEET_SAVE_DELAY_MS,
      write: (next) => io.current.write(next),
      onError: (err) => io.current.onError(err),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (id) => window.clearTimeout(id),
    });
    saverRef.current.schedule(sheet);
  }, []);

  // No saver yet means no edit yet, so there is nothing to send.
  const flush = useCallback(() => saverRef.current?.flush() ?? Promise.resolve(), []);

  // Unmounting sends a sheet still waiting in its window rather than dropping
  // it. With nothing waiting it sends nothing, so a mount, StrictMode's double
  // mount included, still writes nothing.
  useEffect(() => () => void saverRef.current?.flush(), []);

  return { schedule, flush };
}
