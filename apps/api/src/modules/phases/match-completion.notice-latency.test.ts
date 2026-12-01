import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { MatchCompletionService } from './match-completion.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Hard rule 3 (T15 addition 1): the "bracket could not be filled" notice runs inside the pad's
 * save, after the last Pool bout. It goes through the job queue, whose client retries for minutes
 * when Redis is down; awaited, it held the pad's hit or End that long. The notice never throws,
 * so it is not waited for: the completion answers at once, and the notice goes on by itself.
 */
const notAnswered = (attempt: Promise<unknown>) =>
  Promise.race([
    attempt.then(() => 'answered'),
    new Promise((resolve) => setTimeout(() => resolve('still waiting'), 50)),
  ]);

describe('the completion of a bout whose bracket could not be filled', () => {
  it('does not wait for a notice that never answers', async () => {
    quietFailedCalls();
    const supabase = mockSupabase(
      {
        matches: { rows: [{ id: 'm-pool', phases: { type: 'pool', tournament_id: 't-1' } }] },
        tournaments: {
          rows: [
            {
              id: 't-1',
              name: 'Longsword Open',
              event_id: 'event-1',
              events: { organization_id: 'org-1', organizations: { slug: 'blue-club' } },
            },
          ],
        },
        organization_members: {
          rows: [{ organization_id: 'org-1', user_id: 'u-owner', role: 'owner' }],
        },
      },
      { account_emails: () => ({ data: [], error: null }) },
    );
    const phases = {
      populateBracket: vi.fn(() =>
        Promise.reject(new OwnWordsError('the write of bracket_slots: no code')),
      ),
    };
    // The queue's client, retrying a Redis that is down: it never answers.
    const notifications = { sendImmediate: vi.fn(() => new Promise<void>(() => {})) };
    const service = new MatchCompletionService(
      supabase as never,
      { assertResultMutationAllowed: vi.fn(() => Promise.resolve()) } as never,
      undefined,
      phases as never,
      undefined,
      undefined,
      notifications as never,
      { get: vi.fn(() => 'myclash.test') } as never,
    );
    (service as unknown as { logger: { error: () => void } }).logger.error = () => undefined;

    expect(await notAnswered(service.onMatchCompleted('m-pool'))).toBe('answered');
    // The notice is on its way all the same.
    await vi.waitFor(() => expect(notifications.sendImmediate).toHaveBeenCalled());
  });
});
