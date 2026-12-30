import type { OutboxEntry } from './db';
import { clockOnWire } from './clock-on-wire';
import { enqueue } from './outbox';
import { sideOnWire, type QueuedSide } from './queued-side';

/** A score correction as the pad's panel gives it. */
export type NewCorrection = Omit<
  Parameters<typeof enqueue>[0],
  'kind' | 'clientUuid' | 'occurredAt' | 'side' | 'points'
> & { side: QueuedSide; points: number };

/**
 * A score correction's row in the queue (ruling 2054), written before any network call, as a card is
 * (`queueCard`). Its corner rides in `cardedColor`, for the inbox to name the side.
 */
export function queueCorrection(correction: NewCorrection): Promise<number> {
  return enqueue({
    kind: 'correction',
    clientUuid: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    ...correction,
  });
}

/**
 * What the door takes of a correction: the one body, for the queue's send and for the panel's own
 * on a bout that has ended. The server stamps the round. No free text: the public reads the table.
 */
export const correctionBody = (
  entry: Pick<
    OutboxEntry,
    'clientUuid' | 'registrationId' | 'teamId' | 'points' | 'occurredAt' | 'clockTimeMs'
  >,
  sequence: number,
  sentAt: string,
) => ({
  clientUuid: entry.clientUuid,
  sequence,
  ...sideOnWire(entry),
  points: entry.points,
  occurredAt: entry.occurredAt,
  sentAt,
  clockTimeMs: clockOnWire(entry),
});
