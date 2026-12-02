/**
 * The super admin's force cleanup delete runs the same erasure as an account's own deletion (operator
 * ruling 1263). It only let the claims go: the profile and the Event rows kept the person's data, and
 * nobody could find them by the account any more.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, type TableSeed } from '../../common/testing/supabase-chain';
import { AdminUsersService, DELETION_REFERENCE_CHECKS } from './admin-users.service';

const LEA = 'u-lea';
const ADMIN = 'u-admin';
const COUNTS = { global_persons: 1, persons: 2 };

function world(
  seeds: Record<string, TableSeed> = {},
  redact = async () => COUNTS,
  removal = { ok: true, status: 200, data: null, detail: null },
) {
  const empty: TableSeed = { rows: [] };
  const db = mockSupabase({
    ...Object.fromEntries(DELETION_REFERENCE_CHECKS.map(({ table }) => [table, empty])),
    audit_log: { data: null, error: null },
    ...seeds,
  });
  /** What happened, in order: the erasure, its receipt, each row write, the account's removal. */
  const steps: unknown[] = [];
  const ask = db.from.getMockImplementation()!;
  db.from.mockImplementation((table) => {
    const chain = ask(table);
    for (const verb of ['update', 'delete', 'insert'] as const) {
      const write = chain[verb].getMockImplementation() as (row?: unknown) => typeof chain;
      chain[verb].mockImplementation((row?: unknown) => {
        steps.push(`${verb} ${table}`);
        return write(row);
      });
    }
    return chain;
  });
  const erasure = {
    redactSubject: vi.fn(async (uid: string) => {
      steps.push(`erase ${uid}`);
      return redact();
    }),
    recordErasure: vi.fn(async (...receipt: unknown[]) => {
      steps.push(['receipt', ...receipt]);
    }),
  };
  const deleteAuthAdminUser = vi.fn(async (uid: string) => {
    steps.push(`remove ${uid}`);
    return removal;
  });
  const service = new AdminUsersService(
    { ...db, deleteAuthAdminUser } as never,
    {} as never,
    { get: () => undefined } as never,
    erasure as never,
  );
  const audit = () =>
    db.writes
      .filter((w) => w.table === 'audit_log')
      .map(({ row }) => [(row as AuditRow).action, (row as AuditRow).payload_json]);
  return { service, steps, erasure, deleteAuthAdminUser, audit, db };
}
interface AuditRow {
  action: string;
  actor_user_id: string;
  payload_json: unknown;
}

describe('the force cleanup delete erases the person (ruling 1263)', () => {
  it('erases and writes the receipt before anything else, then removes the account', async () => {
    const { service, steps, audit } = world();
    await service.deletePlatformUser(LEA, ADMIN, 'cleanup');

    expect(steps).toEqual([
      `erase ${LEA}`,
      ['receipt', LEA, 'account_deletion', COUNTS],
      'insert audit_log',
      'delete platform_roles',
      'delete organization_members',
      'delete push_subscriptions',
      'delete notification_preferences',
      'delete follows',
      'delete event_broadcast_recipients',
      `remove ${LEA}`,
      'insert audit_log',
    ]);
    expect(audit()).toEqual([
      ['user.erase', { erased: COUNTS }],
      ['user.delete', { mode: 'cleanup', cleanup_applied: true }],
    ]);
  });

  it('an erasure that fails stops it: no receipt, no clean-up, no removal', async () => {
    const { service, steps } = world({}, async () => {
      throw new Error('redact persons: boom');
    });
    await expect(service.deletePlatformUser(LEA, ADMIN, 'cleanup')).rejects.toThrow('boom');
    expect(steps).toEqual([`erase ${LEA}`]);
  });

  it('a removal that fails leaves the row that says who erased the person', async () => {
    quietFailedCalls();
    const refusal = { ok: false, status: 500, data: null, detail: null };
    const { service, audit, db } = world({}, undefined, refusal);
    await expect(service.deletePlatformUser(LEA, ADMIN, 'cleanup')).rejects.toThrow();

    expect(audit()).toEqual([['user.erase', { erased: COUNTS }]]);
    const [row] = db.writes.filter((w) => w.table === 'audit_log').map((w) => w.row as AuditRow);
    expect(row).toMatchObject({ actor_user_id: ADMIN, entity_type: 'user', entity_id: LEA });
  });

  it('a safe delete erases nothing: it refuses an account with anything to erase', async () => {
    const { service, steps, audit } = world();
    await service.deletePlatformUser(LEA, ADMIN, 'safe');

    expect(steps).toEqual([`remove ${LEA}`, 'insert audit_log']);
    expect(audit()).toEqual([['user.delete', { mode: 'safe', cleanup_applied: false }]]);
  });

  it('an account it may not delete is not erased', async () => {
    const owner = { organization_id: 'org-1', user_id: LEA, role: 'owner' };
    const { service, steps } = world({ organization_members: { rows: [owner] } });

    await expect(service.deletePlatformUser(LEA, ADMIN, 'cleanup')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.deletePlatformUser(ADMIN, ADMIN, 'cleanup')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(steps).toEqual([]);
  });
});
