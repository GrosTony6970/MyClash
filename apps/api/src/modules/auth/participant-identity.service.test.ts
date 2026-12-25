import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { ParticipantIdentityService } from './participant-identity.service';
import { mockSupabase, selectsFor, supabaseFrom } from '../../common/testing/supabase-chain';

const EVENT = 'event-1';
const OTHER_EVENT = 'event-2';

function req(cookies: Record<string, string>): FastifyRequest {
  return { cookies } as unknown as FastifyRequest;
}

/**
 * A SupabaseService double whose `getAuthUser` answers for a claimed user. It has
 * no `anon` client on purpose: the raw GoTrue read must not be asked.
 */
function supabaseWith(opts: {
  userId?: string | null;
  personId?: string | null;
  personError?: string;
}) {
  const from = supabaseFrom({
    persons: {
      data: opts.personId ? { id: opts.personId } : null,
      error: opts.personError ? { message: opts.personError } : null,
    },
  });
  return {
    service: { from },
    getAuthUser: vi.fn(async (_token: string) => (opts.userId ? { id: opts.userId } : null)),
    from,
  };
}

/** The guest session rows the service checks for sign-out. */
const SESSIONS = {
  guest_sessions: {
    rows: [
      { id: 'gs-live', revoked_at: null, persons: { claimed_by_user_id: null } },
      {
        id: 'gs-signed-out',
        revoked_at: '2027-05-22T08:00:00+00:00',
        persons: { claimed_by_user_id: null },
      },
      // Opened on a name before an account claimed it (ruling 265).
      { id: 'gs-on-account', revoked_at: null, persons: { claimed_by_user_id: 'tom-account' } },
      // A row whose person did not come back: nothing says "no account holds it".
      { id: 'gs-no-person', revoked_at: null },
    ],
  },
};

function guestJwt(payload: { sub?: string; person_id: string; event_id: string } | Error) {
  return {
    verify: vi.fn(() => {
      if (payload instanceof Error) throw payload;
      return { sub: 'gs-live', ...payload };
    }),
  };
}

describe('ParticipantIdentityService — claimed accounts', () => {
  it('resolves the persons row for THIS event', async () => {
    const supabase = supabaseWith({ userId: 'user-1', personId: 'person-1' });
    const service = new ParticipantIdentityService(
      supabase as never,
      guestJwt(new Error()) as never,
    );

    await expect(service.resolvePersonId(req({ 'sb-access-token': 'tok' }), EVENT)).resolves.toBe(
      'person-1',
    );
  });

  it('prefers the account over a stale guest cookie on the same device', async () => {
    const supabase = supabaseWith({ userId: 'user-1', personId: 'person-claimed' });
    const guest = guestJwt({ person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(
      service.resolvePersonId(req({ 'sb-access-token': 'tok', mc_guest: 'guest-tok' }), EVENT),
    ).resolves.toBe('person-claimed');
    expect(guest.verify).not.toHaveBeenCalled();
  });

  it('is nobody at an Event with no row of the account, not the guest who had the phone before', async () => {
    const supabase = mockSupabase({ ...SESSIONS, persons: { data: null, error: null } });
    const service = new ParticipantIdentityService(
      { ...supabase, getAuthUser: async () => ({ id: 'ben' }) } as never,
      // Anna picked her name on this phone, and her session is still good.
      guestJwt({ person_id: 'anna', event_id: EVENT }) as never,
    );

    await expect(
      service.resolvePersonId(req({ 'sb-access-token': 'tok', mc_guest: 'g' }), EVENT),
    ).resolves.toBeNull();
  });

  it('leaves the guest alone when the login is over', async () => {
    const supabase = mockSupabase(SESSIONS);
    const service = new ParticipantIdentityService(
      { ...supabase, getAuthUser: async () => null } as never,
      guestJwt({ person_id: 'anna', event_id: EVENT }) as never,
    );

    await expect(
      service.resolvePersonId(req({ 'sb-access-token': 'old', mc_guest: 'g' }), EVENT),
    ).resolves.toBe('anna');
  });

  it('asks the login check that outlives a GoTrue blip, with the cookie it was sent', async () => {
    const supabase = supabaseWith({ userId: 'user-1', personId: 'person-1' });
    const service = new ParticipantIdentityService(
      supabase as never,
      guestJwt(new Error()) as never,
    );

    await service.resolvePersonId(req({ 'sb-access-token': 'tok' }), EVENT);

    expect(supabase.getAuthUser.mock.calls).toEqual([['tok']]);
  });

  it('fails loudly when the roster row cannot be read, rather than calling the account nobody', async () => {
    const supabase = supabaseWith({ userId: 'user-1', personError: 'connection reset' });
    const guest = guestJwt({ person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    const read = service.resolvePersonId(req({ 'sb-access-token': 'tok', mc_guest: 'g' }), EVENT);

    await expect(read).rejects.toThrow(/connection reset/);
    // Not a 401 in disguise, and not the guest behind it: the account was never ruled out.
    await expect(read).rejects.not.toBeInstanceOf(UnauthorizedException);
    expect(guest.verify).not.toHaveBeenCalled();
  });
});

describe('ParticipantIdentityService — guest sessions', () => {
  it('resolves the person named by the guest JWT', async () => {
    const supabase = mockSupabase(SESSIONS);
    const guest = guestJwt({ person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBe(
      'person-guest',
    );
    // The double ignores the projection: only this holds the column the check reads.
    expect(selectsFor(supabase.from, 'guest_sessions')).toEqual([
      'revoked_at, persons ( claimed_by_user_id )',
    ]);
  });

  it.each([
    ['a name an account holds', 'gs-on-account'],
    ['a person the read did not hand back', 'gs-no-person'],
  ])('treats a session on %s as no identity (ruling 265)', async (_what, sub) => {
    const supabase = mockSupabase(SESSIONS);
    const guest = guestJwt({ sub, person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBeNull();
  });

  it('treats a signed-out session as no identity, although its cookie still verifies', async () => {
    const supabase = mockSupabase(SESSIONS);
    const guest = guestJwt({ sub: 'gs-signed-out', person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBeNull();
  });

  it('treats a session with no row as no identity', async () => {
    const supabase = mockSupabase(SESSIONS);
    const guest = guestJwt({ sub: 'gs-gone', person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBeNull();
  });

  it('fails loudly when the session row cannot be read, rather than signing the guest out', async () => {
    const supabase = mockSupabase({
      guest_sessions: { data: null, error: { message: 'connection reset' } },
    });
    const guest = guestJwt({ person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).rejects.toThrow(
      /connection reset/,
    );
  });

  it('REFUSES a guest cookie minted for a DIFFERENT event', async () => {
    // The bug this service was extracted to fix. The old private copy returned
    // payload.person_id without comparing event_id, so a tablet holding
    // Saturday's session resolved Saturday's person while browsing Sunday.
    // my-schedule filtered by event and looked merely empty; a pass would have
    // been ISSUED against the mismatched pair.
    const supabase = mockSupabase({});
    const guest = guestJwt({ person_id: 'person-guest', event_id: OTHER_EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBeNull();
  });

  it('treats an expired or forged guest token as no identity, not as an error', async () => {
    const supabase = mockSupabase({});
    const service = new ParticipantIdentityService(
      supabase as never,
      guestJwt(new Error('expired')) as never,
    );

    await expect(service.resolvePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBeNull();
  });
});

describe('ParticipantIdentityService.requirePersonId', () => {
  it('401s when neither identity is present', async () => {
    const supabase = mockSupabase({});
    const service = new ParticipantIdentityService(
      supabase as never,
      guestJwt(new Error()) as never,
    );

    await expect(service.requirePersonId(req({}), EVENT)).rejects.toThrow(
      /authentication required/i,
    );
  });

  it('returns the id when one is', async () => {
    const supabase = mockSupabase(SESSIONS);
    const guest = guestJwt({ person_id: 'person-guest', event_id: EVENT });
    const service = new ParticipantIdentityService(supabase as never, guest as never);

    await expect(service.requirePersonId(req({ mc_guest: 'tok' }), EVENT)).resolves.toBe(
      'person-guest',
    );
  });
});
