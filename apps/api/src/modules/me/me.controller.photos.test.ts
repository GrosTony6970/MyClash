import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { MeController } from './me.controller';

/**
 * `GET me/events` carries, per Event, whether she has photos there (slice 6, the Photos tab) and whether
 * her recap is there (ruling 1907, the Recap tab).
 */
describe('MeController.events — her photos and her recap per Event', () => {
  it('marks an Event where she sent a photo from her personal space, and one whose recap is ready', async () => {
    const db = mockSupabase({
      event_photos: { rows: [{ id: 'ph-1', event_id: 'e-1', uploader_user_id: 'uid-1' }] },
    });
    const supabase = { ...db, getAuthUser: vi.fn(async (token: string) => ({ id: token })) };
    const listed = [
      {
        event: {
          id: 'e-1',
          status: 'completed',
          startDate: '2026-12-26',
          // Never reached: her photos are deleted some time after it.
          endDate: '2126-12-27',
          timezone: 'UTC',
        },
      },
    ];
    const me = { listMyEvents: vi.fn(async () => listed) };
    const did = { fought: true, refereed: false, followed: false, taught: false };
    const part = { did, over: true, disqualified: false };
    const recap = { partsOfUser: vi.fn(async () => new Map([['e-1', part]])) };
    const controller = new MeController(me as never, supabase as never, recap as never);

    const events = await controller.events({
      headers: { authorization: 'Bearer uid-1' },
      cookies: {},
    } as never);

    expect(me.listMyEvents).toHaveBeenCalledWith({ userId: 'uid-1', staff: null });
    expect(recap.partsOfUser).toHaveBeenCalledWith(
      'uid-1',
      [{ id: 'e-1', ended: true }],
      expect.any(Date),
    );
    expect(events).toEqual([{ ...listed[0], hasMyPhotos: true, recapReady: true }]);
  });
});
