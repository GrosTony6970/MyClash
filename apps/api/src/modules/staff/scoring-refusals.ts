import { ForbiddenException, HttpException, UnauthorizedException } from '@nestjs/common';
import type { OrgRole } from '@myclash/types';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { EVENT_RESULTS_FROZEN } from '../matches/event-results-frozen';

/**
 * A staff session, or a bout, of an Event that is completed or archived, on a door no ruling
 * keeps open (a clock press with no id, a sign-in, a desk's heartbeat). Still a 403: the
 * sign-in screen words it by its status. With the code a pad says for an Event that is over:
 * with none, a referee read the server's English sentence.
 */
export const eventNotOpenForStaff = () =>
  new ForbiddenException({
    message: 'Event is not open for staff scoring',
    code: EVENT_RESULTS_FROZEN,
  });

/**
 * The refusals of "who may score" that are about the PERSON, not about one
 * bout (rulings 244, 245). Each meets every hit a pad holds, so the pad stops
 * its queue at the first one and says why on its bar: it knows them by their
 * `code`. A refusal about the bout (another piste, another Event) carries no
 * code of its own: the pad holds that one hit and its queue goes on.
 */
export const staffAccountDisabled = () =>
  new ForbiddenException({ message: 'Staff account is disabled', code: 'staff_account_disabled' });

export const staffRoleNotAllowed = () =>
  new ForbiddenException({
    message: 'Staff account role cannot use this surface',
    code: 'staff_role_not_allowed',
  });

/**
 * An organiser's door asked with no account. A pad sends a tap answered 401
 * to its sign-in screen (ruling 342), and a tablet whose PIN session is alive
 * meets this door too (Unlock on a bout with auto-lock on): somebody IS signed
 * in there, so that answer carries a code and the pad says "only an
 * organiser". Still a 401: an account whose login ran out is renewed on one.
 */
export const organizerSessionRequired = (pinSessionAlive: boolean) =>
  new UnauthorizedException(
    pinSessionAlive
      ? { message: 'Organizer session required', code: 'organizer_session_required' }
      : 'Organizer session required',
  );

/**
 * A power PROBED beside a door its caller passes: true, or false when it is refused (a role too low,
 * a PIN session, a bout gone). A fault is no refusal, and throws: read as a "no", a blip told an
 * organiser "only an organiser", for good, where a 500 is asked again (ruling 1148).
 * `database_refused` is a 400 that says nothing about the caller, so it throws too.
 */
export async function isGranted(probe: Promise<unknown>): Promise<boolean> {
  try {
    await probe;
    return true;
  } catch (refused) {
    const isRefusal =
      refused instanceof HttpException &&
      refused.getStatus() < 500 &&
      (refused.getResponse() as { code?: unknown }).code !== DATABASE_REFUSED_CODE;
    if (!isRefusal) throw refused;
    return false;
  }
}

/**
 * An account's role check, for a scoring route: "no role in this organisation"
 * is said with its own code. A failed read and a missing login pass through as
 * they are: neither is a verdict about the account. Answers the role, so what else
 * it allows is asked with no second read.
 */
export async function mayScore(roleCheck: Promise<OrgRole>): Promise<OrgRole> {
  try {
    return await roleCheck;
  } catch (refused) {
    if (!(refused instanceof ForbiddenException)) throw refused;
    throw new ForbiddenException({ message: refused.message, code: 'account_cannot_score' });
  }
}
