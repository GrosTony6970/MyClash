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
import {
  EVENT as LOGIN_EVENT,
  PIN,
  accountRow as loginAccountRow,
  build,
  eventRow,
  pinHash,
  signInQueue,
} from './staff.service.login.fixtures';

/**
 * A new PIN ends the scoring pads signed in with the old one (ruling 1051).
 *
 * The staff token carries the account's `pin_changed_at` as read with the PIN hash its sign-in was
 * checked against (`pca`). Each request reads the stored value with the status and asks for the
 * SAME value. The organiser resets Marie's PIN at 10:00:00.700. A tablet that signed in with the
 * old PIN at 10:00:00.200, in the same second, carries the old value: refused, with a 401, so the
 * pad goes to its sign-in screen and keeps its queue (ruling 342). No time is compared, so no
 * second is shared.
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

const OLD_PIN_AT = '2026-12-19T10:00:00.2+00:00';
const RESET_AT = '2026-12-19T10:00:00.7+00:00';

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

/** A pad whose token carries `pca` (absent: a token issued before the claim), against `row`. */
function padWithToken(pca: string | undefined, row = accountRow()) {
  const supabase = mockSupabase({
    event_staff_accounts: { data: row, error: null },
    events: { data: EVENT, error: null },
    event_staff_lice_assignments: { data: [], error: null },
  });
  const claims = { sub: 'staff-1', event_id: EVENT.id, type: 'staff', iat: 1_800_000_000 };
  const jwt = { verify: () => (pca === undefined ? claims : { ...claims, pca }) };
  const service = new StaffService(supabase as never, {} as never, jwt as never, {} as never);
  const lices = () =>
    (
      service as unknown as { listAssignedLices: (req: FastifyRequest) => Promise<unknown> }
    ).listAssignedLices(staffRequest());
  return { supabase, lices };
}

async function refusalOf(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => 'accepted',
    (error: unknown) => error,
  );
}

describe('a staff session and its PIN', () => {
  it('refuses a sign-in checked against the old PIN in the same second as the reset, with a 401', async () => {
    const { lices } = padWithToken(OLD_PIN_AT);

    const refused = await refusalOf(lices());

    expect(refused).toBeInstanceOf(UnauthorizedException);
    expect((refused as UnauthorizedException).getResponse()).not.toHaveProperty('code');
  });

  it('accepts a sign-in with the current PIN', async () => {
    const { lices } = padWithToken(RESET_AT);

    await expect(lices()).resolves.toEqual([]);
  });

  it('refuses a token issued before the PIN claim existed', async () => {
    const { lices } = padWithToken(undefined);

    expect(await refusalOf(lices())).toBeInstanceOf(UnauthorizedException);
  });

  it('still refuses a disabled account with its own 403, whatever the token', async () => {
    const { lices } = padWithToken(RESET_AT, accountRow({ status: 'disabled' }));

    const refused = await refusalOf(lices());

    expect(refused).toBeInstanceOf(ForbiddenException);
    expect((refused as ForbiddenException).getResponse()).toMatchObject({
      code: 'staff_account_disabled',
    });
  });

  it('reads the PIN value in the same read as the status, scoped to the token', async () => {
    const { supabase, lices } = padWithToken(RESET_AT);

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

describe('a sign-in carries the PIN it was checked against', () => {
  it('signs the pin_changed_at of the row whose hash it verified, read in that same read', async () => {
    const hash = await pinHash(PIN);
    const { service, supabase, sign } = build({
      events: { rows: [eventRow(LOGIN_EVENT)] },
      event_staff_accounts: signInQueue(loginAccountRow(hash, { pin_changed_at: OLD_PIN_AT })),
      event_staff_lice_assignments: { rows: [] },
    });

    await service.login({ eventId: LOGIN_EVENT, username: 'marie', pin: PIN } as never);

    expect(selectsFor(supabase.from, 'event_staff_accounts')[0]).toBe(
      'id,event_id,display_name,username,pin_hash,status,role,pin_changed_at',
    );
    expect(sign).toHaveBeenCalledWith(
      { sub: 'staff-1', event_id: LOGIN_EVENT, type: 'staff', pca: OLD_PIN_AT },
      expect.any(Date),
    );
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
