/**
 * Lena's name comes into the semi-final Anna is already in: the bout did not move. Lena's follower
 * gets his alert. Anna's has one already: written again while it waits, left alone once it rang.
 */
import { describe, expect, it, vi } from 'vitest';
import { supabaseFrom } from '../common/testing/supabase-chain';
import { FollowNotificationSchedulerService } from './follow-notification-scheduler.worker';

describe('the followers of a bout whose names are what changed', () => {
  const follow = (person: string, follower: string) => ({
    followed_person_id: person,
    follower_user_id: follower,
    notify_match_start: true,
  });
  const entrant = (key: string) => ({
    id: `reg-${key}`,
    person_id: `p-${key}`,
    persons: { given_name: key, family_name: '' },
  });
  const world = () =>
    supabaseFrom({
      matches: {
        data: [
          {
            id: 'semi',
            scheduled_at: '2026-05-02T10:30:00.000Z',
            red_registration_id: 'reg-anna',
            blue_registration_id: 'reg-lena',
          },
        ],
        error: null,
      },
      registrations: { data: [entrant('anna'), entrant('lena')], error: null },
      follows: { data: [follow('p-anna', 'marc'), follow('p-lena', 'zoe')], error: null },
      notification_preferences: { data: [], error: null },
    });
  const setFor = async (held: unknown) => {
    const queue = {
      add: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(held),
    };
    const service = new FollowNotificationSchedulerService(
      queue as never,
      { service: { from: world() } } as never,
    );
    await service.scheduleMatchStartingMany(
      ['semi'],
      new Date('2026-05-02T10:25:00.000Z'),
      undefined,
      {
        newSides: new Set(['semi|reg-lena']),
      },
    );
    return queue.add.mock.calls.map((call) => (call[1] as { userId: string }).userId).sort();
  };

  it("sets none for the other Fighter's follower when the queue holds none", async () => {
    expect(await setFor(null)).toEqual(['zoe']);
  });

  it('leaves the one that rang already: a sent alert is kept a day', async () => {
    const sent = { remove: vi.fn(), finishedOn: 1, returnvalue: 'sent' };
    expect(await setFor(sent)).toEqual(['zoe']);
  });

  it('writes it again when it failed: it rang for nobody', async () => {
    const failed = { remove: vi.fn(), finishedOn: 1, returnvalue: null };
    expect(await setFor(failed)).toEqual(['marc', 'zoe']);
  });

  it('writes it again while it still waits: it names the opponent, who was not known', async () => {
    expect(await setFor({ remove: vi.fn() })).toEqual(['marc', 'zoe']);
  });
});
