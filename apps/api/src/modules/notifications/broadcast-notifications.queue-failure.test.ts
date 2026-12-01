import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { mockSupabase, scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { BroadcastNotificationsService } from './broadcast-notifications.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/** The broadcast of one recipient whose delivery the queue refuses; `marked` is its mark's answer. */
async function queueRefuses(marked: { error: { message: string; code: string } | null }) {
  const person = { id: 'person-1', claimed_by_user_id: 'user-1', email: 'one@example.com' };
  const recipient = { id: 'recipient-1', person_id: 'person-1', user_id: 'user-1' };
  const supabase = mockSupabase({
    persons: { data: [person], error: null },
    event_broadcast_notifications: {
      data: { id: 'broadcast-1', recipient_count: 1 },
      error: null,
    },
    event_broadcast_recipients: [{ data: [recipient], error: null }, marked],
    audit_log: { data: null, error: null },
  });
  const service = new BroadcastNotificationsService(
    supabase as never,
    {} as never,
    {
      sendImmediate: vi
        .fn()
        .mockRejectedValue(new Error('Job broadcast-9a8b7c6d-1111 cannot contain :')),
    } as never,
  );
  const answer = await service.sendToEventPersons(
    'event-1',
    'instructor-user',
    ['person-1'],
    'hello',
    'test',
  );
  const mark = writesTo(supabase, 'event_broadcast_recipients').find((w) => w.op === 'update');
  return { answer, mark };
}

describe('a broadcast recipient whose delivery is not queued', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.clearAllMocks();
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  // The Platform log shows the stored words, and the queue's own sentence names the job, whose id
  // can hold an account's.
  it('is marked failed in our words, and the request is answered as done', async () => {
    const { answer, mark } = await queueRefuses({ error: null });

    expect(answer).toEqual({ id: 'broadcast-1', recipientCount: 1 });
    expect(mark?.row).toEqual({ delivery_status: 'failed', error: 'Error' });
    expect(scopedTo(mark, 'id')).toBe('recipient-1');
    expect(logged.mock.calls).toEqual([
      ['broadcast broadcast-1: failed to queue delivery for recipient recipient-1: Error'],
    ]);
    expect(captureApiException).not.toHaveBeenCalled();
  });

  it('is reported when its mark is not written, and the request is still answered', async () => {
    const { answer } = await queueRefuses({ error: { message: 'lost', code: '57014' } });

    expect(answer).toEqual({ id: 'broadcast-1', recipientCount: 1 });
    expect(captureApiException).toHaveBeenCalledOnce();
    const [reported, context] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe(
      'the write of event_broadcast_recipients: query_canceled (57014)',
    );
    expect(context).toEqual({ door: 'notifications/broadcasts' });
  });
});
