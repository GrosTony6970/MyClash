import { expect, vi } from 'vitest';
import { BadRequestException, Logger } from '@nestjs/common';
import { AdminOrganizationsService } from './admin-organizations.service';
import { OwnWordsError } from '../../common/log-reason';
import {
  supabaseFrom,
  type ChainResult,
  type RecordedWrite,
  type TableSeed,
} from '../../common/testing/supabase-chain';

/**
 * The platform admin's organisation service over tables routed by name, shared by its fault and
 * owner-assignment test files (ruling 1161). Test-only: it imports vitest.
 */

export const OK: ChainResult = { data: null, error: null };
export const FAULT: ChainResult = {
  data: null,
  error: { message: 'fetch to lea@example.com failed' },
};
export const REFUSED: ChainResult = { data: null, error: { message: 'dup', code: '23505' } };
export const ORG = { id: 'org-1', name: 'Les Lames', slug: 'les-lames' };
export const FOUND: ChainResult = { data: ORG, error: null };
export const ACCOUNT = { id: 'user-new', email: 'lea@example.com', user_metadata: {} };

// supabase-js never rejects: a rejecting call is not a real shape, it stands for a throw that is
// not the database's (a bug), the only kind that can reach a catch-all's last branch.
export const LEAKY = () => Promise.reject(new Error('fetch to lea@example.com failed'));

export const mail = { sendMagicLink: vi.fn(), sendOwnerWelcomePassword: vi.fn() };
export const auth = {
  getAuthAdminUser: vi.fn(),
  listAuthAdminUsers: vi.fn(),
  createAuthAdminUser: vi.fn(),
  deleteAuthAdminUser: vi.fn(),
};

/**
 * The service over `byTable`. `override` answers a table's `from()` in place of the double when it
 * returns something (it gets the double, to hand back for the calls it leaves alone).
 */
export function serviceOver(
  byTable: Record<string, TableSeed>,
  override: (table: string, tables: (table: string) => unknown) => unknown = () => undefined,
) {
  const writes: RecordedWrite[] = [];
  const tables = supabaseFrom({ audit_log: OK, ...byTable }, writes);
  const from = vi.fn((table: string) => override(table, tables) ?? tables(table));
  const generateLink = vi
    .fn()
    .mockResolvedValue({ data: { properties: { hashed_token: 'code-1' } }, error: null });
  const supabase = { service: { from, auth: { admin: { generateLink } } }, ...auth };
  const service = new AdminOrganizationsService(
    supabase as never,
    { resolveUsers: vi.fn().mockResolvedValue(new Map()) } as never,
    { leaguesHoldingResultsOf: vi.fn(), rerankAfterDelete: vi.fn() } as never,
    mail as never,
    { get: (_key: string, fallback?: string) => fallback } as never,
  );
  return { service, from: tables, writes };
}

/** An audit write that throws (see LEAKY). */
export const leakyAudit = (table: string) =>
  table === 'audit_log' ? { insert: vi.fn(LEAKY) } : undefined;

export const failure = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (e: unknown) => e,
  );

export async function expectFault(call: Promise<unknown>, message: string) {
  const fault = await failure(call);
  expect(fault).toBeInstanceOf(OwnWordsError);
  expect((fault as Error).message).toBe(message);
}

export function expectDatabaseRefusal(error: unknown) {
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toEqual({
    code: 'database_refused',
    message: 'The database refused this request.',
  });
}

/** Silences `level` and returns the lines the service wrote at it (not databaseFailed's own). */
export function linesOf(level: 'error' | 'warn') {
  const spy = vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  return () =>
    spy.mock.calls
      .filter((_, i) => (spy.mock.contexts[i] as { context?: string }).context !== 'Database')
      .map(([line]) => line as string);
}

/** The doubles' default answers: an account found, made or listed, every mail sent. */
export function resetDoubles() {
  vi.clearAllMocks();
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  mail.sendMagicLink.mockResolvedValue(undefined);
  mail.sendOwnerWelcomePassword.mockResolvedValue(undefined);
  auth.getAuthAdminUser.mockResolvedValue({ ok: true, status: 200, data: ACCOUNT, detail: {} });
  auth.listAuthAdminUsers.mockResolvedValue({ ok: true, status: 200, data: { users: [] } });
  auth.createAuthAdminUser.mockResolvedValue({ ok: true, status: 200, data: ACCOUNT, detail: {} });
  auth.deleteAuthAdminUser.mockResolvedValue({ ok: true, status: 200, detail: {} });
}
