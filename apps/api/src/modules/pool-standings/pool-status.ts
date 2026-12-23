import { FOUGHT_STATUSES } from '../matches/fought-match';

/** Whether a bout of a Pool has started: one is running, paused or completed. A voided one is not. */
export function poolStartedOf(bouts: readonly { status: string }[]): boolean {
  return bouts.some(({ status }) => (FOUGHT_STATUSES as readonly string[]).includes(status));
}

/**
 * Whether a Pool is over, from the statuses of its bouts: it has one, and each is completed. A voided
 * bout is not, so a Pool that holds one stays in progress. The standings say it on each Pool, and the
 * bracket is filled on it.
 */
export function poolStatusOf(bouts: readonly { status: string }[]): 'in_progress' | 'completed' {
  return bouts.length > 0 && bouts.every(({ status }) => status === 'completed')
    ? 'completed'
    : 'in_progress';
}
