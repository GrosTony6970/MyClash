import { apiRequest } from '@myclash/api-client';
import type { DayHoursSheet } from '@myclash/schedule-core';
import { requestLoginHeader } from '@/lib/login-cookie';
import { readFailed } from '@/lib/page-reads';

/** The hours of the Event's days, from the planner's sheet; null when they cannot be read. Server only. */
export async function fetchDayHours(
  eventId: string,
  apiUrl: string,
): Promise<DayHoursSheet | null> {
  const read = await apiRequest<DayHoursSheet>(
    apiUrl,
    `/api/v1/events/${eventId}/programme/config`,
    { cache: 'no-store', headers: await requestLoginHeader() },
  );
  if (read.ok) return read.data;
  readFailed();
  return null;
}
