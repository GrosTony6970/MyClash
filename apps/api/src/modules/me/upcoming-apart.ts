import { NotFoundException, type Logger } from '@nestjs/common';

/**
 * "Next up" reads each of her Events apart (ruling 1143). Anna fights at Events A and B; when
 * Event B's read fails she still sees Event A's items, and the answer says some Events are
 * missing (`partial`). The failed Event is left out with a warning that names it. An Event deleted
 * between the two reads (`readEventClock` answers a 404) is a race, not a failure: it is left out
 * without a word, and `partial` stays false.
 */
export async function readEachEventApart<T extends { event: { id: string } }, R>(
  targets: readonly T[],
  read: (target: T) => Promise<R[]>,
  logger: Pick<Logger, 'warn'>,
): Promise<{ items: R[]; partial: boolean }> {
  const answers = await Promise.all(
    targets.map(async (target) => {
      try {
        return { items: await read(target), failed: false };
      } catch (error) {
        if (error instanceof NotFoundException) return { items: [], failed: false };
        const why = error instanceof Error ? error.message : String(error);
        logger.warn(`Next up: Event ${target.event.id} not read, left out: ${why}`);
        return { items: [], failed: true };
      }
    }),
  );
  return { items: answers.flatMap((a) => a.items), partial: answers.some((a) => a.failed) };
}
