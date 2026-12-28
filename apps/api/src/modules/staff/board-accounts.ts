import { parseStaffRole, staffRoleUsesLices } from '@myclash/types';
import type { BoardAccountInput } from './live-board';
import type { LiveBoardAccount } from './live-board-payload';

/**
 * Can this account score a bout? A disabled account cannot sign in, and one moved to another job is
 * refused by the pad. Both keep their pistes, for the day the organiser puts them back.
 */
export const canScore = (account: { status: string | null; role: string | null }): boolean =>
  account.status === 'active' && staffRoleUsesLices(parseStaffRole(account.role));

/** Flatten accounts + assignments into the reassign picker's option list. */
export function buildBoardAccounts(
  accounts: BoardAccountInput[],
  assignments: Array<{ staff_account_id: string; lice_id: string }>,
): LiveBoardAccount[] {
  return accounts.map((a) => ({
    accountId: a.id,
    name: a.display_name,
    username: a.username,
    status: a.status,
    canScore: canScore(a),
    lastSeenAt: a.last_seen_at,
    liceIds: assignments.filter((x) => x.staff_account_id === a.id).map((x) => x.lice_id),
  }));
}
