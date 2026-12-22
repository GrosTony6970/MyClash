import { randomUUID } from 'node:crypto';
import { nextBackupRun, previousBackupRun, shouldRunScheduledBackup } from './backup-core.mjs';

/**
 * The nightly backup's scheduler (ruling 217). A slot that meets the ops lock held (a restore, a
 * delete-all, an upload) or a deploy running stays PENDING and is tried on every tick until it
 * starts; when the next slot of the schedule in force arrives first, the night is recorded as a
 * failed backup.
 *
 * `start(slot)` (its `slotAt` is when the night was due) resolves `'running'` once the lock is TAKEN (not when the backup ends), `'busy'`, or
 * `'failed'` (the lock could not be written: a run that failed, recorded with its own cause).
 * One attempt at a time: a tick that lands during an attempt does nothing.
 * The pending slot lives in memory, and `resume` finds it again at start from the history: a
 * deploy that refused the night and then replaced the runner does not lose it (2026-12-07).
 */
export function createScheduledBackup({ start, recordMissed }) {
  let lastRunKey = null;
  let pending = null;
  let inFlight = false;

  return {
    /**
     * Once, at start: the latest slot is pending again when the history holds no scheduled record
     * since it (no run, no failure, no missed night). Its window is still open by definition: the
     * next slot has not come. The next tick tries it, even when that tick is past the slot's minute
     * (a runner started at 03:00:45 first ticks at 03:01:15); a tick in the slot's own minute takes
     * the same slot over, once. A slot older than the last change of its times was never due under it.
     */
    resume(schedule, history, now = new Date()) {
      const slot = previousBackupRun(schedule, now);
      if (slot === null) return;
      const slotAt = new Date(slot);
      if (schedule.timingSince && Date.parse(schedule.timingSince) > slotAt.getTime()) return;
      const seen = history.some(
        (record) => record?.scheduled === true && Date.parse(record.startedAt) >= slotAt.getTime(),
      );
      if (!seen) pending = { runKey: slot, slotAt };
    },
    async tick(schedule, now = new Date()) {
      if (inFlight) return 'in-flight';
      if (pending && slotIsOver(schedule, pending, now)) {
        const missed = pending;
        pending = null;
        await recordMissed(missed, now);
      }
      const decision = shouldRunScheduledBackup(schedule, now, lastRunKey);
      if (decision.shouldRun && decision.runKey) {
        lastRunKey = decision.runKey;
        pending = { runKey: decision.runKey, slotAt: startOfMinute(now) };
      }
      if (!pending) return 'idle';
      inFlight = true;
      try {
        const result = await start(pending);
        // 'busy' and 'deploy' wait: the night keeps its last refusal, the cause of a missed one.
        // 'failed' ran and failed for its own cause (its history line says it): no retry.
        if (result === 'busy' || result === 'deploy') pending.refusal = result;
        else pending = null;
        return result;
      } finally {
        inFlight = false;
      }
    },
  };
}

/** Read from the CURRENT schedule: a change while a night waits moves its end. Off = over. */
function slotIsOver(schedule, slot, now) {
  const next = nextBackupRun(schedule, slot.slotAt);
  return next === null || now.getTime() >= Date.parse(next);
}

function startOfMinute(date) {
  const copy = new Date(date);
  copy.setUTCSeconds(0, 0);
  return copy;
}

/**
 * A night that never started, as a backup history entry: the screen's "last backup" shows it. Its
 * cause is the night's last refusal: another operation, or a deploy (or a deploy check that could
 * not answer: the runner's log has a `[deploy-lock]` line then).
 */
export function missedBackupRecord(slot, now) {
  const deploy = slot.refusal === 'deploy';
  return {
    id: randomUUID(),
    kind: 'backup',
    status: 'failed',
    startedAt: slot.slotAt.toISOString(),
    dueAt: slot.slotAt.toISOString(),
    finishedAt: now.toISOString(),
    scheduled: true,
    // The screen words the code (en + fr); the sentence is for the log and an old screen.
    code: deploy ? MISSED_DEPLOY_CODE : MISSED_BACKUP_CODE,
    error: deploy
      ? 'The scheduled backup did not run: a deploy held .deploy.lock, or the runner could not tell, until its time was over.'
      : 'The scheduled backup did not run: another operation was running until its time was over.',
  };
}

export const MISSED_BACKUP_CODE = 'scheduled_backup_missed';
export const MISSED_DEPLOY_CODE = 'scheduled_backup_missed_deploy';
