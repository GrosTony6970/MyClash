import type { WakeNotices } from './wake-notice-state';

/**
 * Which strains of the server the operator was told of (ops dashboard slice 8, ruling 1635), by the
 * time each one started. The worker writes it (`workers/traffic-watch.ts`), the ops agent's door reads it.
 */
export const TRAFFIC_STATE_KEY = 'ops-agent:traffic';

const HOUR_MS = 60 * 60 * 1000;
/** At most one alarm in this time, however often the server goes in and out of strain. */
const QUIET_MS = 3 * HOUR_MS;

/**
 * Whether the operator was told of a strain: during it (the check comes a little after its end), or
 * less than 3 hours before its end. A strain that still lasts 3 hours after the last alarm is news
 * again; an alarm for a later strain tells nothing of one whose own call failed.
 */
export function wasTold(state: WakeNotices, { from, to }: { from: number; to: number }): boolean {
  return Object.values(state).some(({ toldAt }) => {
    const told = Date.parse(toldAt ?? '');
    return (told >= from && told <= to + HOUR_MS) || (told <= to && to - told < QUIET_MS);
  });
}
