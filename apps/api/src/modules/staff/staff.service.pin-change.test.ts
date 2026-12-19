import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { StaffService, STAFF_COOKIE_NAME } from './staff.service';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';

/**
 * A new PIN ends the scoring pads signed in with the old one (ruling 1051).
 *
 * The organiser gives Marie's account a new PIN at 10:00:00.700. The tablet that signed in at
 * 09:12 with the old PIN carries a token issued then (`iat`, whole seconds): its next request is
 * answered 401, so the pad goes to its sign-in screen and keeps its queue (ruling 342). A tablet
 * that signs in with the new PIN at 10:00:00.900 has `iat` 10:00:00, which is before the reset by
 * the clock but in the same second: it stays signed in.
 */

const EVENT = {
  id: 'event-1',
  organization_id: 'org-1',
  slug: 'fal-2026',
  name: 'FAL 2026',
  status: 'running',
  start_date: '2026-08-08',
  end_date: '2099-12-31',
};

const RESET_AT = '2026-12-19T10:00:00.700Z';
const RESET_SECOND = Date.parse('2026-12-19T10:00:00Z') / 1000;

function accountRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'staff-1',
    event_id: EVENT.id,
    display_name: 'Marie Dubois',
    username: 'marie',
    pin_hash: 'x',
    status: 'active',
    role: 'scoring',
    pin_changed_at: RESET_AT,
    ...overrides,
  };
}

function staffRequest(): FastifyRequest {
  return { cookies: { [STAFF_COOKIE_NAME]: 'token' }, headers: {} } as unknown as FastifyRequest;
}

/** A pad whose token was issued at `iat` (seconds), against the stored account `row`. */
function padSignedInAt(iat: number, row = accountRow()) {
  const supabase = mockSupabase({
    event_staff_accounts: { data: row, error: null },
    events: { data: EVENT, error: null },
    event_staff_lice_assignments: { data: [], error: null },
  });
  const jwt = { verify: () => ({ sub: 'staff-1', event_id: EVENT.id, type: 'staff', iat }) };
  const service = new StaffService(supabase as never, {} as never, jwt as never, {} as never);
  const lices = () =>
    (
      service as unknown as { listAssignedLices: (req: FastifyRequest) => Promise<unknown> }
    ).listAssignedLices(staffRequest());
  return { supabase, lices };
}

describe('a staff session and its PIN', () => {
  it('refuses a token issued before the PIN changed, with a 401', async () => {
    const { lices } = padSignedInAt(RESET_SECOND - 3 * 60 * 60);

    const refused = await lices().catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(UnauthorizedException);
    expect((refused as UnauthorizedException).getResponse()).not.toHaveProperty('code');
  });

  it('accepts a token issued after the PIN changed', async () => {
    const { lices } = padSignedInAt(RESET_SECOND + 1);

    await expect(lices()).resolves.toEqual([]);
  });

  it('accepts a sign-in in the same second as the reset', async () => {
    const { lices } = padSignedInAt(RESET_SECOND);

    await expect(lices()).resolves.toEqual([]);
  });

  it('still refuses a disabled account with its own 403, whatever the token', async () => {
    const { lices } = padSignedInAt(RESET_SECOND + 1, accountRow({ status: 'disabled' }));

    const refused = await lices().catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(ForbiddenException);
    expect((refused as ForbiddenException).getResponse()).toMatchObject({
      code: 'staff_account_disabled',
    });
  });

  it('reads the PIN time in the same read as the status, scoped to the token', async () => {
    const { supabase, lices } = padSignedInAt(RESET_SECOND + 1);

    await lices();

    expect(selectsFor(supabase.from, 'event_staff_accounts')).toEqual([
      'id,event_id,display_name,username,pin_hash,status,role,pin_changed_at',
    ]);
    expect(filtersFor(supabase.from, 'event_staff_accounts', 'eq')).toEqual([
      ['event_id', EVENT.id],
      ['id', 'staff-1'],
    ]);
  });
});

describe('the writes that set a PIN', () => {
  function admin() {
    const supabase = mockSupabase({
      events: { data: EVENT, error: null },
      event_staff_accounts: { data: accountRow(), error: null },
    });
    const orgs = { assertOrgRole: async () => 'editor' };
    const service = new StaffService(supabase as never, orgs as never, {} as never, {} as never);
    return { supabase, service };
  }

  it('a PIN reset stamps the moment it is written', async () => {
    const { supabase, service } = admin();
    const before = Date.now();

    await service.resetPin(EVENT.id, 'staff-1', { pin: '246810' } as never, 'user-1');

    const row = writesTo(supabase, 'event_staff_accounts')[0]?.row as Record<string, string>;
    const stamped = Date.parse(row['pin_changed_at'] ?? '');
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());
  });

  it('a new account stamps its first PIN', async () => {
    const { supabase, service } = admin();
    const before = Date.now();

    await service.createAccount(
      EVENT.id,
      { displayName: 'Marie Dubois', username: 'marie', pin: '246810' } as never,
      'user-1',
    );

    const row = writesTo(supabase, 'event_staff_accounts')[0]?.row as Record<string, string>;
    expect(Date.parse(row['pin_changed_at'] ?? '')).toBeGreaterThanOrEqual(before);
  });
});
