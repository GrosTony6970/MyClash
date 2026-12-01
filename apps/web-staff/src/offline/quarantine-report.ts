/**
 * quarantine-report.ts — what this device is still holding, in a form that is
 * safe to send.
 *
 * The `rejected` store keeps the server's OWN message (`rejectedReason`),
 * because a 400 body carries a real explanation and the operator inbox shows
 * it. That message must not leave the device: a refusal can embed the offending
 * value, and this repo is public (hard rule 7). So the report carries a closed
 * code set derived from the refusal's own code or its message, never the message.
 *
 * Pure: no fetch, no Dexie, no React — same shape as `failure-kind.ts` beside
 * it, and for the same reason. The mapping is a decision worth testing.
 */

import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';

/** A press or a step on a completed match (the API's `late-press.ts`). */
const BOUT_COMPLETED = 'bout_completed';

export type QuarantineReasonCode =
  /** The match was over when the entry arrived. */
  | 'match_closed'
  /** The server rejected the shape or values of the exchange. */
  | 'validation'
  /** A sequence collision that survived the one resequence retry. */
  | 'sequence'
  /** Anything unmapped. Deliberately present rather than dropped. */
  | 'other';

/**
 * Map a server refusal to a code.
 *
 * A taken number and a match that is over are read by the refusal's own code (ruling 1148): the
 * API's sentences for them are no contract. The three codes of a round stay 'other': the debrief
 * says "bout already over", and the match of each is in play (`round_not_waiting` and, mostly,
 * `round_not_open` mean a round that has not come yet). Everything else by substring matching
 * against the API's messages rather than a status code, because the status says little: the drain
 * holds a 400, a 409 (an Event that is over) and a 403 (both bucket to 'other'). Unrecognised text
 * buckets to 'other' instead of being guessed at; a wrong code is worse than an honest unknown.
 *
 * Of the words, "already completed", "already closed" and "sequence" are for a row an older build
 * held: a tablet's store outlives a deploy, and no refusal of the API of today says them to the
 * queue without a code above.
 */
export function classifyQuarantineReason(reason: string, code?: string): QuarantineReasonCode {
  if (code === SEQUENCE_TAKEN_CODE) return 'sequence';
  if (code === BOUT_COMPLETED) return 'match_closed';
  const text = reason.toLowerCase();
  if (text.includes('already completed') || text.includes('already closed')) return 'match_closed';
  if (text.includes('sequence')) return 'sequence';
  if (text.includes('validation') || text.includes('invalid') || text.includes('expected')) {
    return 'validation';
  }
  return 'other';
}

/** The minimum a rejected entry has to expose to be summarised. */
export interface QuarantinedForReport {
  rejectedReason: string;
  /** The refusal's `code`, when it carried one (`RejectedEntry`). */
  rejectedCode?: string;
  rejectedAt: number;
}

export interface QuarantineSummary {
  quarantinedCount: number;
  /** Distinct codes present, sorted so the payload is stable across syncs. */
  reasonCodes: QuarantineReasonCode[];
  /** ISO timestamp of the oldest still-held exchange, or null when none are. */
  oldestQuarantinedAt: string | null;
}

/**
 * Summarise the held exchanges. An EMPTY store still produces a summary — the
 * report doubles as a heartbeat, and a device that only spoke up when something
 * was wrong would make silence and health indistinguishable.
 */
export function summariseQuarantine(entries: QuarantinedForReport[]): QuarantineSummary {
  if (entries.length === 0) {
    return { quarantinedCount: 0, reasonCodes: [], oldestQuarantinedAt: null };
  }
  const codes = new Set<QuarantineReasonCode>();
  let oldest = entries[0]!.rejectedAt;
  for (const entry of entries) {
    codes.add(classifyQuarantineReason(entry.rejectedReason, entry.rejectedCode));
    if (entry.rejectedAt < oldest) oldest = entry.rejectedAt;
  }
  return {
    quarantinedCount: entries.length,
    reasonCodes: [...codes].sort(),
    oldestQuarantinedAt: new Date(oldest).toISOString(),
  };
}
