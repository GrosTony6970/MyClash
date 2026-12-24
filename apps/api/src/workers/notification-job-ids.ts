/**
 * notification-job-ids.ts — the id a notice is queued under. A leaf: the worker reads it, and so do the
 * modules the worker reads.
 */
import type { NotificationKind } from './notification-scheduler.worker';

/**
 * Custom BullMQ job ids MUST NOT contain ':'.
 *
 * `Job.validateOptions` (bullmq/dist/cjs/classes/job.js) throws
 * `Custom Id cannot contain :` for any id with a colon, unless it splits into
 * exactly 3 parts — a compatibility carve-out for legacy repeatable jobs. The
 * ids here used to be `notification:<kind>:<entity>:<user>` (4 parts), so EVERY
 * `queue.add` threw, and the throw surfaced as a 500 on whatever request was
 * enqueueing. It went unnoticed because the enqueue paths only ever ran with an
 * empty recipient list (unclaimed fighters, sessions with no enrollees yet) —
 * `Promise.all([])` adds nothing. The first real recipient was the instructor
 * "Notify participants" broadcast, which failed for this reason.
 *
 * Separator is '.', which is legal in a Redis key and cannot appear in a UUID
 * or in a notification kind.
 */
export function buildNotificationJobId(
  kind: NotificationKind,
  entityId: string,
  userId: string,
): string {
  return `notification.${kind}.${entityId}.${userId}`;
}

// A follower's alerts. The separator is '.', never ':', as above.
export function buildFollowNotificationJobId(matchId: string, followerUserId: string): string {
  return `follow.match_starting.${matchId}.${followerUserId}`;
}

/** `duty`: the duty, not one row of it (`dutyAlertKey`). */
export function buildFollowRefereeJobId(duty: string, followerUserId: string): string {
  return `follow.referee_starting.${duty}.${followerUserId}`;
}

export function buildFollowWorkshopJobId(sessionId: string, followerUserId: string): string {
  return `follow.workshop_starting.${sessionId}.${followerUserId}`;
}
