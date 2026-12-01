/**
 * apps/api/src/common/auth/platform-role.ts
 *
 * The ONE owner of "what platform role does this user hold".
 *
 * Before this module, fourteen call sites across guards, interceptors and
 * services each hand-rolled the same PostgREST query
 * (`platform_roles … eq('role','super_admin') … maybeSingle()`). That was
 * survivable while `platform_roles.role` had exactly one possible value; with
 * three tiers (migration 0170) it is not. A predicate that answers "is this a
 * super admin" cannot be widened to "is this at least an admin" fourteen times
 * without one of them being missed, and a missed one fails OPEN or fails
 * INVISIBLE depending on which side of a boolean it sits.
 *
 * ## Deliberately a plain function, not a Nest provider
 *
 * `ClubsModule`, `PrivacyModule` and `OrganizationsModule` use the admin guard
 * without providing it: Nest registers a `@UseGuards(Class)` enhancer as an
 * injectable of the *host* module and resolves its constructor from that
 * module's injector, which works only because `SupabaseService` is
 * global. A resolver that were an injectable living in
 * `AdminModule` would fail to resolve in those modules at real boot — the
 * failure mode described in ENGINEERING_LESSONS as UndefinedModuleException.
 * Keeping this a free function, in the style of `insertAuditLog` and
 * `resolveRequestUserId`, sidesteps the whole class of problem.
 *
 * ## A failed read: two answers
 *
 * `readPlatformRole` and `readPlatformTier` throw on one, for the callers their
 * docstrings name. Every other reader fails closed: a missing table (early
 * bootstrap) or a PostgREST error is "holds no platform role". Every previous
 * call site wrapped its query in a bare `catch {}` that returned false; that
 * behaviour is preserved here once instead of fourteen times. An unrecognised
 * `role` string is no role for all of them.
 */
import { ForbiddenException } from '@nestjs/common';
import { parsePlatformRole, atLeastPlatformRole, type PlatformRole } from '@myclash/types';
import type { SupabaseService } from '../../modules/supabase/supabase.service';
import { unreadable } from '../log-reason';
import { ANONYMOUS_USER_ID } from './request-user';

/**
 * Sentinels that are NOT user ids and must never resolve to a tier.
 *
 * `'unknown'` is the historical fallback of the copy-pasted `getActorId()` in
 * the admin controllers, and `'anonymous'` is what `resolveRequestUserId`
 * returns for an unauthenticated caller. Both are plain strings that would
 * otherwise be handed to `.eq('user_id', …)` on a UUID column, where the cast
 * fails and the read ERRORS. Rejecting them before any read keeps a signed-out
 * caller a refusal (here, and in `assertOrgRole`) rather than a failed read.
 */
export const NON_USER_IDS: ReadonlySet<string> = new Set(['', ANONYMOUS_USER_ID, 'unknown']);

/**
 * The platform tier `userId` holds, or `null` for none.
 *
 * Note there is no `.eq('role', …)` filter: the row is fetched and its role
 * parsed, because the question this answers is "which tier", not "is it this
 * tier". Callers that want the old boolean use {@link hasPlatformTier}.
 */
export async function resolvePlatformRole(
  supabase: SupabaseService,
  userId: string | null | undefined,
): Promise<PlatformRole | null> {
  try {
    return await readPlatformRole(supabase, userId);
  } catch {
    // A failed read, or the table absent during early bootstrap — treated as
    // "no platform role", matching what every call site did individually before.
    return null;
  }
}

/**
 * As {@link resolvePlatformRole}, but a failed read throws. For `/me` (operator
 * ruling 295) and the admin sign-in door (ruling 301): the admin site reads "no
 * role" there as "may not come in", so a database fault must not answer it.
 * Every guard keeps the fail-closed reader above, but the ones {@link readPlatformTier} names.
 */
export async function readPlatformRole(
  supabase: SupabaseService,
  userId: string | null | undefined,
): Promise<PlatformRole | null> {
  if (!userId || NON_USER_IDS.has(userId)) return null;

  const { data, error } = await supabase.service
    .from('platform_roles')
    .select('role')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw unreadable('the read of platform_roles', error);
  if (!data) return null;
  return parsePlatformRole((data as { role?: unknown }).role);
}

/** Whether `userId` holds at least `min`. */
export async function hasPlatformTier(
  supabase: SupabaseService,
  userId: string | null | undefined,
  min: PlatformRole,
): Promise<boolean> {
  return atLeastPlatformRole(await resolvePlatformRole(supabase, userId), min);
}

/**
 * As {@link hasPlatformTier}, but a failed read throws. Where "no role" is not the safe answer: a
 * super admin must NOT become a club's member, so a fault read as "no role" let it through; and a super
 * admin's own correction of an over Event, read as a stranger's, is a refusal her pad holds in Review,
 * where it sends a 500 again (ruling 1148).
 */
export async function readPlatformTier(
  supabase: SupabaseService,
  userId: string | null | undefined,
  min: PlatformRole,
): Promise<boolean> {
  return atLeastPlatformRole(await readPlatformRole(supabase, userId), min);
}

/** Whether `userId` holds any platform role at all. */
export async function isPlatformStaff(
  supabase: SupabaseService,
  userId: string | null | undefined,
): Promise<boolean> {
  return (await resolvePlatformRole(supabase, userId)) !== null;
}

/** {@link hasPlatformTier} as an assertion. */
export async function assertPlatformTier(
  supabase: SupabaseService,
  userId: string | null | undefined,
  min: PlatformRole,
  message = 'Platform access required',
): Promise<void> {
  if (!(await hasPlatformTier(supabase, userId, min))) {
    throw new ForbiddenException(message);
  }
}
