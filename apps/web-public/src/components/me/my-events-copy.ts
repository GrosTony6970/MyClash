import type { MyEvent } from './types';

/**
 * The phone's copy of a signed-in person's list of Events. The personal space's Event pages start from that
 * list, so without it a kept page of theirs could show nothing with no network. One person's data: the one
 * step `forgetSchedules` removes it (`schedule-copy.ts`), and so does the server when it knows nobody here.
 */
const KEY = 'myclash:my-events';

export function keepMyEvents(events: MyEvent[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(events));
  } catch {
    // The store is full or refuses: the page works from the server alone.
  }
}

export function keptMyEvents(): MyEvent[] | null {
  try {
    const events = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown;
    return Array.isArray(events) ? (events as MyEvent[]) : null;
  } catch {
    return null;
  }
}

export function forgetMyEvents(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
