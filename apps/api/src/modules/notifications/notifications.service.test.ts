import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { NotificationsService } from './notifications.service';

function makeChain(result: unknown) {
  const chain = {
    select: vi.fn(),
    insert: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
    then: vi.fn((resolve, reject) => Promise.resolve(result).then(resolve, reject)),
  };
  chain.select.mockReturnValue(chain);
  chain.insert.mockReturnValue(chain);
  chain.upsert.mockReturnValue(chain);
  chain.delete.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  return chain;
}

describe('NotificationsService', () => {
  it('returns configured VAPID public key', () => {
    const service = new NotificationsService(
      { service: { from: vi.fn() } } as never,
      {
        get: (key: string) => (key === 'VAPID_PUBLIC_KEY' ? 'public-key' : undefined),
      } as never,
    );

    expect(service.getVapidPublicKey()).toEqual({ publicKey: 'public-key' });
  });

  it('throws when VAPID public key is missing', () => {
    const service = new NotificationsService(
      { service: { from: vi.fn() } } as never,
      {
        get: () => undefined,
      } as never,
    );

    expect(() => service.getVapidPublicKey()).toThrow(BadRequestException);
  });

  it('saves the address for the caller in ONE write, on the address itself (ruling 238)', async () => {
    const saveChain = makeChain({
      data: { id: 'sub-1', endpoint: 'https://push.example/1' },
      error: null,
    });
    const from = vi.fn().mockReturnValue(saveChain);
    const service = new NotificationsService(
      { service: { from } } as never,
      {
        get: () => 'public-key',
      } as never,
    );

    await expect(
      service.subscribe(
        'user-1',
        {
          endpoint: 'https://push.example/1',
          keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
        },
        'Mozilla/5.0',
      ),
    ).resolves.toEqual({ id: 'sub-1', endpoint: 'https://push.example/1' });

    // The conflict target is what moves an address another account saved: without it the write
    // is a second row, and the browser rings for both accounts.
    expect(saveChain.upsert).toHaveBeenCalledWith(
      {
        user_id: 'user-1',
        endpoint: 'https://push.example/1',
        p256dh_key: 'p256dh-key',
        auth_key: 'auth-key',
        user_agent: 'Mozilla/5.0',
        last_seen_at: expect.any(String),
      },
      { onConflict: 'endpoint' },
    );
    expect(from).toHaveBeenCalledTimes(1);
    expect(saveChain.delete).not.toHaveBeenCalled();
    expect(saveChain.select).toHaveBeenCalledWith('id, endpoint');
  });

  it('removes the address of the caller alone, by the address', async () => {
    const deleteChain = makeChain({ data: null, error: null });
    const from = vi.fn().mockReturnValue(deleteChain);
    const service = new NotificationsService(
      { service: { from } } as never,
      {
        get: () => 'public-key',
      } as never,
    );

    await expect(service.unsubscribe('user-1', 'https://push.example/1')).resolves.toEqual({
      deleted: true,
    });

    expect(deleteChain.delete).toHaveBeenCalled();
    expect(deleteChain.eq.mock.calls).toEqual([
      ['user_id', 'user-1'],
      ['endpoint', 'https://push.example/1'],
    ]);
  });

  it('returns default preferences when the user has no row yet', async () => {
    const prefChain = makeChain({ data: null, error: null });
    const from = vi.fn().mockReturnValue(prefChain);
    const service = new NotificationsService(
      { service: { from } } as never,
      {
        get: () => 'public-key',
      } as never,
    );

    await expect(service.getPreferences('user-1')).resolves.toEqual({
      matchStartingMinutesBefore: 10,
      workshopStartingMinutesBefore: 15,
      refereeStartingMinutesBefore: 10,
      scheduleChanges: true,
      resultsPublished: true,
      // Defaults ON: following an organiser is already an explicit opt-in, so
      // the follow itself is the consent and this toggle turns it back off.
      organizerUpdates: true,
      // Also ON by default: a Swiss round auto-pairs, so this is how a fighter
      // learns their next opponent at all.
      swissRoundPublished: true,
      // FightBook is opt-in already (its own switch, off by default): switching it on is consent.
      fightbook: true,
      // One message for each Event, and only when there is something to open (ruling 1914).
      recapReady: true,
      enabled: true,
    });
  });

  it('upserts configurable lead-time preferences', async () => {
    const prefChain = makeChain({
      data: {
        match_starting_minutes_before: '7',
        workshop_starting_minutes_before: '20',
        referee_starting_minutes_before: '12',
        schedule_changes: true,
        results_published: false,
        enabled: true,
      },
      error: null,
    });
    const from = vi.fn().mockReturnValue(prefChain);
    const service = new NotificationsService(
      { service: { from } } as never,
      {
        get: () => 'public-key',
      } as never,
    );

    await expect(
      service.updatePreferences('user-1', {
        matchStartingMinutesBefore: 7,
        workshopStartingMinutesBefore: 20,
        refereeStartingMinutesBefore: 12,
        resultsPublished: false,
      }),
    ).resolves.toMatchObject({
      matchStartingMinutesBefore: 7,
      workshopStartingMinutesBefore: 20,
      refereeStartingMinutesBefore: 12,
      resultsPublished: false,
    });

    expect(prefChain.upsert).toHaveBeenCalledWith(
      {
        user_id: 'user-1',
        match_starting_minutes_before: '7',
        workshop_starting_minutes_before: '20',
        referee_starting_minutes_before: '12',
        results_published: false,
      },
      { onConflict: 'user_id' },
    );
  });

  // Ruling 1914. The double ignores a projection, so both selects are asserted.
  it('saves the recap switch, and reads it back off', async () => {
    const prefChain = makeChain({ data: { recap_ready: false, enabled: true }, error: null });
    const service = new NotificationsService(
      { service: { from: vi.fn().mockReturnValue(prefChain) } } as never,
      { get: () => 'public-key' } as never,
    );

    expect((await service.updatePreferences('user-1', { recapReady: false })).recapReady).toBe(
      false,
    );
    expect(prefChain.upsert).toHaveBeenCalledWith(
      { user_id: 'user-1', recap_ready: false },
      { onConflict: 'user_id' },
    );
    expect((await service.getPreferences('user-1')).recapReady).toBe(false);
    expect(prefChain.select.mock.calls).toEqual([
      [expect.stringMatching(/\brecap_ready\b/)],
      [expect.stringMatching(/\brecap_ready\b/)],
    ]);
  });
});
