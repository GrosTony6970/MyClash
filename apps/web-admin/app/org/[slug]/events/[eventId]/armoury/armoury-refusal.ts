import { failureMessage, type ApiFailure } from '@myclash/api-client';
import { refusalKey, type RefusalKeys } from '@/lib/named-refusal';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The refusals of the Armoury routes, by the body's `code` (`apps/api/src/modules/armoury/
 * armoury-refusals.ts`, and `armoury_rack_empty`, `armoury_off` of `armoury.service.ts`): the
 * exception filter puts a `{ code, message }` body's code at the top level, at any status.
 */
export const ARMOURY_REFUSALS: RefusalKeys = {
  code: {
    armoury_call_not_found: 'organizer.armoury.refusal.callNotFound',
    armoury_off: 'organizer.armoury.refusal.off',
    armoury_call_moved: 'organizer.armoury.refusal.callMoved',
    armoury_match_elsewhere: 'organizer.armoury.refusal.matchElsewhere',
    armoury_side_unknown: 'organizer.armoury.refusal.sideUnknown',
    armoury_match_started: 'organizer.armoury.refusal.matchStarted',
    armoury_team_twice: 'organizer.armoury.refusal.teamTwice',
    armoury_match_has_weapons: 'organizer.armoury.refusal.matchHasWeapons',
    armoury_match_left_call: 'organizer.armoury.refusal.matchLeftCall',
    armoury_seat_not_in_match: 'organizer.armoury.refusal.seatNotInMatch',
    armoury_seat_above_size: 'organizer.armoury.refusal.seatAboveSize',
    armoury_face: 'organizer.armoury.refusal.face',
    armoury_fix_unknown_roll: 'organizer.armoury.refusal.fixUnknownRoll',
    armoury_weapon_unknown: 'organizer.armoury.refusal.weaponUnknown',
    armoury_exchange_needs_two: 'organizer.armoury.refusal.exchangeNeedsTwo',
    armoury_faces_spent: 'organizer.armoury.refusal.facesSpent',
    armoury_kind: 'organizer.armoury.refusal.kind',
    armoury_seat_count: 'organizer.armoury.refusal.seatCount',
    armoury_rack_empty: 'organizer.armoury.refusal.rackEmpty',
  },
};

/** The sentence for a refused Armoury read or press; else `failureMessage`. Null for an abort. */
export function armouryCallRefusal(r: ApiFailure, t: Translate, fallback: string): string | null {
  const key = refusalKey(r, ARMOURY_REFUSALS);
  return key ? t(key) : failureMessage(r, t, fallback);
}
