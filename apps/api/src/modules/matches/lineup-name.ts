import type { LineupRow } from '@myclash/types/lineups';
import { personName } from '../referees/referee-match-assignments';

/**
 * The name of a member's row, as a line-up, a declared order and "who scored" embed it. A leaf: the
 * TV payload's read (`on-piste-read.ts`) and the read of a pair (`orders/orders-read.ts`), which the
 * summary's teams read, both ask here.
 */

/** The embed of a line-up's member row: null for a number with no named member. */
export type LineupSlotEmbed = {
  person_id: string | null;
  persons: { given_name: string | null; family_name: string | null } | null;
} | null;

/** The member a line-up names. A force delete keeps the row and drops its Person (ruling 1181). */
export function lineupNameOf(slot: LineupSlotEmbed): Pick<LineupRow, 'name' | 'removed'> {
  return {
    name: slot?.persons ? personName(slot.persons) : null,
    removed: slot?.person_id === null,
  };
}
