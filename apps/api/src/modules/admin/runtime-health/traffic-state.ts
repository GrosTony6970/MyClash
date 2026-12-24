import type { WakeNotices } from './wake-notice-state';

/**
 * Which strains of the server the operator was told of (ops dashboard slice 8, ruling 1635), by the
 * time each one started. The worker writes it (`workers/traffic-watch.ts`), the ops agent's door reads it.
 */
export const TRAFFIC_STATE_KEY = 'ops-agent:traffic';

const HOUR_MS = 60 * 60 * 1000;
/** At most one alarm in this time, however often the server goes in and out of strain. */
const QUIET_MS = 3 * HOUR_MS;

/** Whether the ops agent was woken for the strain that began at `from` (ISO, as the runner writes it). */
export const wasTold = (state: WakeNotices, from: string): boolean => !!state[from]?.toldAt;

/**
 * Whether an alarm was given less than 3 hours ago: the next strain then waits, and is news again if it
 * still lasts after that. It was not told, so the next daily email says it.
 */
export const isQuiet = (state: WakeNotices, now: number): boolean =>
  Object.values(state).some(({ toldAt }) => now - Date.parse(toldAt ?? '') < QUIET_MS);
