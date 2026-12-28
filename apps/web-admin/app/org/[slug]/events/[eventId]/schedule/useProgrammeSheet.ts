'use client';

import { useEffect, useState } from 'react';
import type { SuggestConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { loadPlannerSheet } from './schedule-reads';
import type { DayToExtend } from './day-hours-refusal';
import { refusalText } from './schedule-mutations';
import type { TournamentOption } from './sheet-inputs';
import { keepLiveRows, longerHours } from './sheet-rows';
import { useStoredSheet } from './useStoredSheet';

export interface ProgrammeSheet {
  /** Null until the sheet has loaded, and for good if the load failed. */
  config: SuggestConfig | null;
  /** The sheet without an edit that is not `valid`: what the board lays bouts with. */
  valid: SuggestConfig | null;
  /** The sheet as the server has it: the hours the board shows, and the server judges by. */
  stored: SuggestConfig | null;
  /** The Event's Tournaments, for the per-Tournament rows. */
  tournaments: TournamentOption[];
  loadFailed: boolean;
  /** The last refused save, cleared by the next save that lands. */
  saveError: string | null;
  /** Take an edit: shown at once, saved after a pause in typing when `valid`. Answers the sheet as taken. */
  edit: (next: SuggestConfig, valid: boolean) => SuggestConfig;
  /**
   * Send a waiting sheet now, and wait until every save has settled. One that was refused is sent again:
   * what stood outside its hours can be gone, after a Suggest, a Generate or a Reset.
   */
  flush: () => Promise<void>;
  /**
   * Give one day the hours a refused drop asked for: the Event itself, when it has no other day. Answers
   * why they were not saved, or null.
   */
  extendDay: (day: DayToExtend, isOnlyDay: boolean) => Promise<string | null>;
}

/**
 * The planner's sheet (ADR-018): read once per Event, saved as it changes.
 *
 * Called by the schedule page, above the grid's remount key, never by the
 * planner: the grid remounts the planner after Save, Reset and Generate and when
 * its panel collapses, and a read by each fresh mount could land before the last
 * mount's save.
 *
 * THE RACES, named. A read landing after an edit would put back the number
 * just replaced, so the sheet is read in its own effect keyed on the Event
 * alone, not on the refresh key the grid bumps after it moves a bar, and
 * StrictMode's first pass is aborted so exactly one read lands. Saves are
 * serialised by ./sheet-saver. Two organisers with the planner open are
 * last-write-wins with no realtime signal: the sheet is one person's job. The
 * board changes one day of it too (`extendDay`), on the sheet read again then.
 *
 * Nothing here writes on mount. A save starts only from `edit`, which change
 * handlers call.
 */
export function useProgrammeSheet(args: {
  apiUrl: string;
  eventId: string;
  /** After each save that lands. */
  onSaved?: () => void;
}): ProgrammeSheet {
  const { apiUrl, eventId } = args;
  const { t } = useI18n();
  const { config, setConfig, tournaments, loadFailed, loaded } = useSheetLoad(apiUrl, eventId);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastValid, setLastValid] = useState<SuggestConfig | null>(null);

  const words = (err: unknown) =>
    refusalText(err, t, t('organizer.schedulePage.planner.sheetSaveFailed'));
  const { stored, schedule, flush, save } = useStoredSheet({
    url: `${apiUrl}/api/v1/events/${eventId}/programme/config`,
    loaded,
    onSaved: args.onSaved,
    onSettled: (err) => setSaveError(err === null ? null : words(err)),
  });

  function edit(next: SuggestConfig, valid: boolean): SuggestConfig {
    const known = new Set(tournaments.map((tournament) => tournament.id));
    const sheet = { ...next, tournaments: keepLiveRows(next.tournaments, known) };
    setConfig(sheet);
    // The first edit of all, not valid: the sheet as it was read still is.
    setLastValid((before) => (valid ? sheet : (before ?? config)));
    if (valid) schedule(sheet);
    return sheet;
  }

  const valid = lastValid ?? config;

  async function extendDay(day: DayToExtend, isOnlyDay: boolean): Promise<string | null> {
    // What was typed here first, then the sheet as it is now: another organiser can have changed it.
    await flush();
    const now = await loadPlannerSheet(apiUrl, eventId, new AbortController().signal);
    if (!now.ok) return t('organizer.schedulePage.planner.sheetSaveFailed');
    const longer = { ...now.data.sheet, ...longerHours(now.data.sheet, day, isOnlyDay) };
    setConfig(longer);
    setLastValid(longer);
    const err = await save(longer);
    return err === null ? null : words(err);
  }

  return { config, valid, stored, tournaments, loadFailed, saveError, edit, flush, extendDay };
}

/**
 * The sheet and the Event's Tournaments, read together, once per Event, as the organiser
 * (ruling 166b): the sheet is saved whole, and a row whose Tournament is not in the list is
 * dropped on save, so neither may come from a read that leaves a draft Tournament out.
 */
function useSheetLoad(apiUrl: string, eventId: string) {
  const [config, setConfig] = useState<SuggestConfig | null>(null);
  const [loaded, setLoaded] = useState<SuggestConfig | null>(null);
  const [tournaments, setTournaments] = useState<TournamentOption[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void loadPlannerSheet(apiUrl, eventId, controller.signal).then((planner) => {
      if (controller.signal.aborted) return;
      // A sheet that did not load must not look like a fresh one: edits typed
      // over stand-in numbers would replace the Event's real sheet on save.
      if (!planner.ok) return setLoadFailed(true);
      setConfig(planner.data.sheet);
      setLoaded(planner.data.sheet);
      setTournaments(planner.data.tournaments);
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  return { config, setConfig, tournaments, loadFailed, loaded };
}
