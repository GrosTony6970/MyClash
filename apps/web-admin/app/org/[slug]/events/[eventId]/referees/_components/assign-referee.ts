import { apiRequest } from '@myclash/api-client';
import { assignFailureText } from '@/lib/referee-reasons';

/** What an assign came to. `refusal` is null when there are no words (an aborted send). */
export type AssignAnswer =
  /** `notTold`: through the lock, the referees whose new duty could not be sent. */
  { assigned: true; refusal: null; notTold?: number } | { assigned: false; refusal: string | null };

/** One referee for one slot. `confirm` goes ahead over Discouraged reasons the organiser has seen. */
export interface AssignPick {
  poolId: string;
  /** The place of the unit, which may accept several roles. */
  slotIndex: number;
  /** The role the referee takes there (`roleFor`). */
  role: string;
  personId: string;
  confirm: boolean;
  /** Whom the pick replaces (`replacesOf`); undefined: every holder of the role. */
  replaces: string[] | undefined;
  /** Only the bouts nobody holds in the place, nobody replaced (ruling 1072). The server finds them. */
  onlyEmptyBouts?: boolean;
  /** The board is locked: the server unlocks it, assigns, and locks it again as it was (UX U4). */
  throughLock?: boolean;
}

type Translate = Parameters<typeof assignFailureText>[0];

/**
 * ONE owner of "assign this referee" (quick win O8): the Event's referee board and the
 * board hook of the Pools, bracket and Swiss tabs each sent their own copy. The answer
 * carries the refusal in words, for the picker, and the board the server sends back.
 */
export async function postAssignment<Board extends { notTold?: number }>(
  apiUrl: string,
  eventId: string,
  pick: AssignPick,
  t: Translate,
  fallback: string,
): Promise<{ answer: AssignAnswer; board: Board | null }> {
  const { poolId, slotIndex, role, personId, confirm, replaces, onlyEmptyBouts, throughLock } =
    pick;
  const r = await apiRequest<Board>(apiUrl, `/api/v1/events/${eventId}/referee-assignments`, {
    method: 'POST',
    body: {
      poolId,
      slotIndex,
      role,
      personId,
      ...(confirm ? { confirm } : {}),
      ...(replaces ? { replaces } : {}),
      ...(onlyEmptyBouts ? { onlyEmptyBouts } : {}),
      ...(throughLock ? { throughLock } : {}),
    },
  });
  // The one checker refuses by reason (ADR-016): the sentence the organiser needs in
  // order to pick somebody else, or confirm.
  if (!r.ok) {
    return { answer: { assigned: false, refusal: assignFailureText(t, r, fallback) }, board: null };
  }
  const { notTold } = r.data;
  return {
    answer: { assigned: true, refusal: null, ...(notTold ? { notTold } : {}) },
    board: r.data,
  };
}
