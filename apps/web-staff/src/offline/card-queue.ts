import { enqueue } from './outbox';
import type { QueuedSide } from './queued-side';

/**
 * A card's row in the queue: what every card carries, around its side (`QueuedSide`). Who is on
 * for that side is read where the row is added (`enqueue`), never handed in by the screen.
 */
export function queueCard(
  card: Omit<Parameters<typeof enqueue>[0], 'kind' | 'clientUuid' | 'occurredAt'> & {
    side: QueuedSide;
  },
): Promise<number> {
  return enqueue({
    kind: 'penalty',
    clientUuid: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    ...card,
  });
}
