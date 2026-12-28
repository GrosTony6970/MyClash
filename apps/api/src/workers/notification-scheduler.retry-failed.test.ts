/**
 * `sendImmediate` with `retryFailed` (ruling 1928). Léa's notice failed at 09:05: her phone's push service was
 * out of reach. BullMQ keeps the failed job under its id, and a held job stops the next one, so at 10:05 she would be
 * told nothing. With the option, a job that failed gives its place. Every other kind keeps the rule it had.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  NotificationSchedulerService,
  type ScheduledNotificationJob,
} from './notification-scheduler.worker';

const JOB: ScheduledNotificationJob = {
  kind: 'recap_ready',
  entityId: 'e-open',
  userId: 'u-lea',
  title: 'Your recap is ready',
  body: 'Open des Deux Rives in a few cards, ready to share.',
  url: '/me/events/open-des-deux-rives/recap',
};
const ID = 'notification.recap_ready.e-open.u-lea';

function scheduler(failed: boolean | null) {
  const held = {
    data: JOB,
    isFailed: vi.fn(async () => failed === true),
    remove: vi.fn(async () => undefined),
  };
  const queue = {
    getJob: vi.fn(async () => (failed === null ? undefined : held)),
    add: vi.fn(async () => undefined),
  };
  const service = new NotificationSchedulerService(queue as never, {} as never);
  return { service, queue, held };
}

describe('a notice asked for again while its job is held', () => {
  it('takes the place of the one that failed', async () => {
    const { service, queue, held } = scheduler(true);
    await service.sendImmediate(JOB, { retryFailed: true });
    expect(held.remove).toHaveBeenCalledTimes(1);
    expect(held.remove.mock.invocationCallOrder[0]).toBeLessThan(
      queue.add.mock.invocationCallOrder[0]!,
    );
    expect(queue.add).toHaveBeenCalledExactlyOnceWith(
      'send',
      JOB,
      expect.objectContaining({ jobId: ID }),
    );
  });

  it('is not queued when the one held waits, is being sent, or was sent', async () => {
    const { service, queue, held } = scheduler(false);
    await service.sendImmediate(JOB, { retryFailed: true });
    expect(held.remove).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('without the option a failed one still holds its place, and nobody asks', async () => {
    const { service, queue, held } = scheduler(true);
    await service.sendImmediate(JOB);
    expect(held.isFailed).not.toHaveBeenCalled();
    expect(held.remove).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('is queued when nothing is held', async () => {
    const { service, queue } = scheduler(null);
    await service.sendImmediate(JOB, { retryFailed: true });
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});
