/**
 * An over Event is a super admin's to correct (ruling 251). Whether she IS one is a read, and a read
 * that fails is not a "no": her pad stopped its queue on `account_cannot_score`, a refusal, where it
 * sends a fault again (ruling 1148).
 */
import { ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, type TableSeed } from '../../common/testing/supabase-chain';
import { StaffService } from './staff.service';

const USER = 'a0000000-0000-4000-8000-000000000001';
const MATCH = 'b0000000-0000-4000-8000-000000000001';
const REQ = { cookies: {}, headers: {} } as never;

/** One bout of one Event; the caller is an account with no role in the organisation. */
function setup(status: string, platformRoles: TableSeed) {
  const event = { id: 'event-1', organization_id: 'org-1', status, end_date: '2026-10-03' };
  const db = mockSupabase({
    matches: {
      rows: [
        {
          id: MATCH,
          lice_id: 'lice-1',
          phase_id: 'phase-1',
          locked_at: null,
          phases: {
            tournaments: {
              id: 't-1',
              event_id: 'event-1',
              lock_config_json: null,
              events: event,
            },
          },
        },
      ],
    },
    events: { rows: [event] },
    platform_roles: platformRoles,
  });
  const noRole = vi.fn().mockRejectedValue(new ForbiddenException('no role'));
  const staff = new StaffService(
    db as never,
    { assertOrgRole: noRole } as never,
    {} as never,
    {} as never,
  );
  vi.spyOn(
    staff as never as { getSupabaseUserId: () => Promise<string> },
    'getSupabaseUserId',
  ).mockResolvedValue(USER);
  return staff;
}

const DOORS: Array<[string, (staff: StaffService) => Promise<unknown>]> = [
  ['a correction', (s) => s.authorizeMatchScoring(REQ, MATCH, 'leave-account-to-handler')],
  ["a bout's record", (s) => s.authorizeMatchRecordRead(REQ, MATCH)],
];

describe.each(['completed', 'archived'])('a super admin on a %s Event', (status) => {
  beforeEach(quietFailedCalls);
  afterEach(() => vi.restoreAllMocks());

  it.each(DOORS)('%s: her role not read is a fault, never "no role"', async (_door, press) => {
    await expect(press(setup(status, LOST))).rejects.toThrow(lostOf('the read of platform_roles'));
  });

  it.each(DOORS)('%s: her role read lets her pass', async (_door, press) => {
    const held = { rows: [{ user_id: USER, role: 'super_admin' }] };
    await expect(press(setup(status, held))).resolves.not.toThrow();
  });

  it.each(DOORS)('%s: no role is still the refusal', async (_door, press) => {
    await expect(press(setup(status, { rows: [] }))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('a running Event', () => {
  it('does not ask for the platform role at all', async () => {
    const press = DOORS[0]![1];
    await expect(press(setup('running', LOST))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
