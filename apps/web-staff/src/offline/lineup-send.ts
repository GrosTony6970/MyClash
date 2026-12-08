/**
 * How a queued change of fighter goes to the server: `POST /matches/:id/lineups` (2a call 14).
 * The server takes each tap once by its `clientUuid`, and answers a resend with the saved row.
 */
import { fetchRenewingLogin, type components } from '@myclash/api-client';
import type { OutboxEntry } from './db';
import { pressTimes, tabletTime, type TabletTime } from './press-age';

/** The body of the line-up door, as the API's own schema types it. */
export type LineupBody = components['schemas']['CreateLineupDto'];

/**
 * What a queued change says to the server, built at EVERY send: the server reads only how long ago
 * the tap was made. `rewrites` is sent as an explicit null when the change corrects none, and `duel`
 * when it is of no duel (a relay row, a row queued before slice 6b), as every optional field of the
 * pad. The team's and the Fighter's names stay on the tablet.
 */
export function lineupBody(entry: OutboxEntry, now: TabletTime = tabletTime()): LineupBody {
  const change = entry.lineup!;
  const { pressedAt, sentAt } = pressTimes(entry, now);
  return {
    clientUuid: entry.clientUuid,
    teamId: change.teamId,
    turn: change.turn,
    position: change.position,
    teamSlotId: change.teamSlotId,
    occurredAt: pressedAt,
    sentAt,
    rewrites: change.rewrites,
    duel: change.duel ?? null,
  };
}

export function postLineup(
  apiUrl: string,
  entry: OutboxEntry,
  now: TabletTime = tabletTime(),
): Promise<Response> {
  return fetchRenewingLogin(apiUrl, `/api/v1/matches/${entry.matchId}/lineups`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(lineupBody(entry, now)),
  });
}
