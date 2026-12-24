/**
 * duty-starts.ts — when a referee duty starts, or goes on, for the two "starting soon" about it
 * (`workers/duty-alert-rings.ts`). The duty's window, for a page, is `duty-windows.ts`: the same
 * Matches, whole.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { wasAttended } from '../matches/attended-bout';
import { hasBeenFought } from '../matches/fought-match';
import {
  type DutyMatch,
  type DutyRef,
  earliestStartIso,
  MATCH_COLUMNS,
  readDutyMatches,
} from './duty-windows';

/** What a reminder asks of a duty's Matches; a voided one is none of them. */
export interface DutyStart {
  /** The earliest placed Match that still waits; null when none is placed or none waits. */
  next: string | null;
  /** Some Match has started or ended: the referee is at work, or was. */
  underWay: boolean;
  /**
   * Somebody came to one of them (`wasAttended`): `underWay`, but for the bouts forfeited from afar. For the
   * alerts that follow the piste (`workers/duty-at-piste.ts`).
   */
  begun: boolean;
  /** When each of them is placed, by id: what a reminder told, to see a move later (`duty-moves.ts`). */
  boutStarts: Record<string, string | null>;
  /** Those that still wait, placed or not. */
  waiting: string[];
}

/**
 * When each duty starts, or goes on, keyed by duty id. Needs no length, so a reminder can be timed even
 * when the Event's sheet cannot be read. One read per 200 Matches and per 200 Pools, not per duty; a
 * failed read throws.
 */
export async function readDutyStarts(
  db: SupabaseClient,
  duties: readonly DutyRef[],
): Promise<Map<string, DutyStart>> {
  const matches = await readDutyMatches(
    db,
    duties,
    `${MATCH_COLUMNS}, status, started_at, ended_at, end_reason`,
  );
  const started = (match: DutyMatch) => hasBeenFought(match.status ?? 'scheduled', null);
  const attended = ({ status = 'scheduled', scheduledAt, ending }: DutyMatch) =>
    wasAttended({
      status,
      scheduledAt,
      startedAt: ending?.startedAt ?? null,
      endedAt: ending?.endedAt ?? null,
      endReason: ending?.reason ?? null,
    });
  return new Map(
    duties.map((duty) => {
      const live = (matches.get(duty.id) ?? []).filter((match) => match.status !== 'voided');
      const waiting = live.filter((match) => !started(match));
      return [
        duty.id,
        {
          next: earliestStartIso(waiting),
          underWay: live.some(started),
          begun: live.some(attended),
          boutStarts: Object.fromEntries(live.map((match) => [match.id, match.scheduledAt])),
          waiting: waiting.map((match) => match.id),
        },
      ];
    }),
  );
}
