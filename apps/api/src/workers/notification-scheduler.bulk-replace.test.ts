/**
 * `sendImmediateBulk` with `replace` (S2 part 2, Task 14): a pool round drawn again tells Cleo her
 * new Pool. The job of the first message is kept a day under the same id, and BullMQ ignores a
 * duplicate id: without `replace`, the second message would be swallowed.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  NotificationSchedulerService,
  type ScheduledNotificationJob,
} from './notification-scheduler.worker';

const JOB: ScheduledNotificationJob = {
  kind: 'pool_round_drawn',
  entityId: 'r2',
  userId: 'u-cleo',
  title: 'Longsword — pool round 2',
  body: 'You go on to pool round 2: Pool 6.',
  url: '/e/winter-games/t/longsword#pools',
};
const ID = 'notification.pool_round_drawn.r2.u-cleo';

function scheduler() {
  const held = { remove: vi.fn(async () => undefined) };
  const queue = {
    getJob: vi.fn(async (id: string) => (id === ID ? held : null)),
    addBulk: vi.fn(async () => undefined),
  };
  const service = new NotificationSchedulerService(
    queue as never,
    { service: { from: vi.fn() } } as never,
  );
  return { service, queue, held };
}

describe('many messages sent at once', () => {
  it('keeps a job held under the same id, as before: no probe, no removal', async () => {
    const { service, queue, held } = scheduler();

    await service.sendImmediateBulk([JOB]);

    expect(queue.getJob).not.toHaveBeenCalled();
    expect(held.remove).not.toHaveBeenCalled();
    expect(queue.addBulk).toHaveBeenCalledTimes(1);
  });

  it('with replace, removes the job held under each id first, then adds the new ones', async () => {
    const { service, queue, held } = scheduler();

    await service.sendImmediateBulk([JOB], { replace: true });

    expect(queue.getJob.mock.calls).toEqual([[ID]]);
    expect(held.remove).toHaveBeenCalledTimes(1);
    expect(held.remove.mock.invocationCallOrder[0]).toBeLessThan(
      queue.addBulk.mock.invocationCallOrder[0]!,
    );
    expect(queue.addBulk).toHaveBeenCalledWith([
      expect.objectContaining({ data: JOB, opts: expect.objectContaining({ jobId: ID }) }),
    ]);
  });
});
