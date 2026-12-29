'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest, type ApiFailure } from '@myclash/api-client';
import type { SuggestConfig } from '@myclash/types';
import type { DayToExtend } from '../schedule/day-hours-refusal';
import { loadPlannerSheet } from '../schedule/schedule-reads';
import { withLongerDay } from '../schedule/sheet-rows';

/**
 * The hours of the Event's days, for the Workshops board (ruling 1878). They live in the planner's sheet,
 * which is saved whole: a day made longer from here is changed on the sheet as it is then, read again.
 *
 * THE RACE, accepted: a planner open elsewhere that saves between that read and this save loses its last
 * numbers, as with two planners open.
 */
export function useDayHours(apiUrl: string, eventId: string, refreshKey: number) {
  const [sheet, setSheet] = useState<SuggestConfig | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Quiet: until it is read, the board shows the window it always had.
    void loadPlannerSheet(apiUrl, eventId, controller.signal).then((read) => {
      if (read.ok) setSheet(read.data.sheet);
    });
    return () => controller.abort();
  }, [apiUrl, eventId, refreshKey]);

  /** Makes one day longer; answers what refused it, or null. */
  const extendDay = useCallback(
    async (day: DayToExtend, isOnlyDay: boolean): Promise<ApiFailure | null> => {
      const now = await loadPlannerSheet(apiUrl, eventId, new AbortController().signal);
      if (!now.ok) return now;
      const longer = withLongerDay(now.data.sheet, day, isOnlyDay);
      const path = `/api/v1/events/${eventId}/programme/config`;
      const saved = await apiRequest(apiUrl, path, { method: 'PUT', body: longer });
      if (!saved.ok) return saved;
      setSheet(longer);
      return null;
    },
    [apiUrl, eventId],
  );

  return { sheet, extendDay };
}
