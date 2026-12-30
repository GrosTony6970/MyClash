/** Queued entries of the sheet that are no hit and no card, as the server will list them. */
import type { MatchProtest, MatchScoreCorrection } from '@myclash/ui';
import { clockOnWire } from './clock-on-wire';
import type { OutboxEntry } from './db';

const besideRow = (entry: OutboxEntry, round: number | null) => ({
  id: entry.clientUuid,
  client_uuid: entry.clientUuid,
  match_id: entry.matchId,
  registration_id: entry.registrationId ?? null,
  team_id: entry.teamId ?? null,
  sequence: entry.sequence,
  round_number: round,
  clock_time_ms: clockOnWire(entry),
  occurred_at: entry.occurredAt,
  voided: false,
  pending: true,
});

export const pendingProtestRow = (entry: OutboxEntry, round: number | null): MatchProtest =>
  besideRow(entry, round);

export const pendingCorrectionRow = (
  entry: OutboxEntry,
  round: number | null,
): MatchScoreCorrection => ({ ...besideRow(entry, round), points: entry.points ?? 0 });
