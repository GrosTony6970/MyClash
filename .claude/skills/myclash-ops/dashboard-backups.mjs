/**
 * The dashboard's Backups page (ops dashboard spec, slice 5, rulings 1601-1605): was every due backup
 * covered? The door's `backup-history` answer gives the schedule, the recorded runs and what each
 * backup set holds; here each of the last 30 due times gets one result:
 *
 *   worked · made good · no copy in the bucket · no copy left · failed · missed · not run ·
 *   not run yet · running now
 *
 * The slots of the schedule come from the ops runner's own module, so the page and the scheduler
 * never disagree on when a backup is due. Every time is compared with the runner's clock
 * (`generatedAt`), never with this machine's. Built field by field, as `dashboard-snapshot.mjs` is.
 */
import {
  backupSetTime,
  normalizeBackupSchedule,
  previousBackupRun,
  setOfRun,
} from '../../../infra/ops-runner/backup-core.mjs';

const FAILED = Object.freeze({ read: 'failed' });
/** Due times shown: 30 nights on the usual daily schedule. The runner keeps 50 runs. */
export const DUE_SHOWN = 30;
const MINUTE = 60_000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObject) : []);
const ms = (v) => (typeof v === 'string' ? Date.parse(v) : Number.NaN);
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : null);
const oneOf = (words, v) => (words.includes(v) ? v : null);

const placeOf = (p) => ({
  database: p?.database === true,
  images: p?.images === true,
  bytes: typeof p?.bytes === 'number' && p.bytes >= 0 ? p.bytes : 0,
});
const holdsAny = (place) => place.database || place.images;
const isWhole = (place) => place.database && place.images;

/** The recorded backups, oldest first. A run counts at the time it was due, or started by hand. */
function runsOf(answer) {
  return list(answer.history)
    .filter((r) => r.kind === 'backup' && Number.isFinite(ms(r.startedAt)))
    .map((r) => ({
      record: r,
      ok: r.status === 'success',
      scheduled: r.scheduled === true,
      missed: typeof r.code === 'string' && r.code.startsWith('scheduled_backup_missed'),
      deploy: r.code === 'scheduled_backup_missed_deploy',
      bucketUsed: typeof r.bucketUsed === 'boolean' ? r.bucketUsed : null,
      start: ms(r.startedAt),
      end: ms(r.finishedAt),
      time: Number.isFinite(ms(r.dueAt)) ? ms(r.dueAt) : ms(r.startedAt),
    }))
    .sort((a, b) => a.time - b.time);
}

/** The set a run made, by the runner's own rule. */
const setOf = (run, sets) => setOfRun(run.record, sets) ?? undefined;

/**
 * The sets, oldest first. The files of a backup in progress are left out: its upload is still to
 * come, and they would read as a backup that left no copy in the bucket. Those of a recorded run
 * stay: it ended while the runner was answering.
 */
function setsOf(answer, runs) {
  const running = isObject(answer.running) ? ms(answer.running.startedAt) : Number.NaN;
  const second = Math.floor(running / 1000) * 1000;
  return list(answer.sets)
    .map((s) => ({
      timestamp: s.timestamp,
      time: backupSetTime(s.timestamp),
      vps: placeOf(s.vps),
      bucket: placeOf(s.bucket),
    }))
    .filter((s) => Number.isFinite(s.time))
    .filter((s) => !(s.time >= second) || runs.some((run) => setOf(run, [s])))
    .sort((a, b) => a.time - b.time);
}

/**
 * The last due times, newest first. From the last change of the schedule's times on, every slot is
 * due, recorded or not; a full history has dropped its oldest runs, so nothing before its first is
 * judged. Before that change only the recorded runs say what was due: an old schedule is not kept.
 */
function dueTimes({ schedule, runs, full, now }) {
  const scheduled = runs.filter((r) => r.scheduled);
  const changed = ms(schedule.timingSince);
  const first = scheduled[0]?.time ?? Number.NaN;
  let from = Number.isFinite(changed) ? changed : first;
  if (full && Number.isFinite(first)) from = Math.max(from, first);
  const due = [];
  if (Number.isFinite(from)) {
    for (let at = now; due.length < DUE_SHOWN;) {
      const slot = ms(previousBackupRun(schedule, new Date(at)));
      if (!(slot >= from)) break;
      due.push(slot);
      at = slot - MINUTE;
    }
  }
  const oldest = due.at(-1) ?? Number.POSITIVE_INFINITY;
  const recorded = scheduled
    .map((r) => Math.floor(r.time / MINUTE) * MINUTE)
    .filter((t) => t < oldest);
  return [...due, ...[...new Set(recorded)].sort((a, b) => b - a)].slice(0, DUE_SHOWN);
}

/**
 * What the bucket and the VPS hold of one backup, in the page's words. A copy that is not there is
 * `no longer kept` when the place holds newer ones only ("keep the last N" deletes the oldest first),
 * and missing (`no`) when the place holds an older one, or nothing.
 */
function copyWord(place, { time, others, lost = false }) {
  if (place && isWhole(place)) return 'yes';
  if (place && holdsAny(place)) return place.database ? 'database only' : 'images only';
  const kept = others.length > 0 && others.every((t) => t > time);
  return kept && !lost ? 'no longer kept' : 'no';
}

/**
 * A failed run whose files are whole on the VPS: `backup.sh` deletes a partial file, so only its
 * upload failed. A run from before that rule has no `bucketUsed`.
 */
const uploadFailed = ({ run, set }) =>
  run !== undefined && !run.ok && run.bucketUsed === true && set !== undefined && isWhole(set.vps);

function bucketWord(backup, { sets, cloud }) {
  // The upload is what failed (ruling 1605): that copy is missing, whatever the bucket answers now,
  // and a bucket still down this morning is the likely case.
  if (uploadFailed(backup) && cloud.read !== 'ok') return 'no';
  const used = backup.run?.bucketUsed ?? cloud.configured;
  if (used === false || cloud.read === 'off') return 'not used';
  if (cloud.read !== 'ok') return 'not read';
  const others = sets.filter((s) => holdsAny(s.bucket)).map((s) => s.time);
  // Never made, or never uploaded: not aged out.
  const lost = backup.run !== undefined && !backup.run.ok;
  return copyWord(backup.set?.bucket, { time: backup.time, others, lost });
}

const vpsWord = (backup, { sets }) =>
  copyWord(backup.set?.vps, {
    time: backup.time,
    others: sets.filter((s) => holdsAny(s.vps)).map((s) => s.time),
  });

/**
 * The whole backup of a window that counts, or undefined: the first that still has a whole copy, or
 * the first. In order: the scheduled run that succeeded, another run that did, a whole set no backup
 * run made (a restore's safety copy, or a backup the runner has no record of), a failed upload.
 */
function wholeBackup(window, sets) {
  const of = (run) => {
    const set = setOf(run, sets);
    return { run, set, time: set?.time ?? run.start, end: run.end };
  };
  const newest = [...window.runs].reverse();
  const candidates = [
    ...newest.filter((r) => r.ok && r.scheduled).map(of),
    ...newest.filter((r) => r.ok && !r.scheduled).map(of),
    ...[...window.loose]
      .reverse()
      .map((set) => ({ run: undefined, set, time: set.time, end: set.time })),
    ...newest.map(of).filter(uploadFailed),
  ];
  return (
    candidates.find(({ set }) => set && (isWhole(set.vps) || isWhole(set.bucket))) ?? candidates[0]
  );
}

/** Why the scheduled backup itself did not do it, in one word; null when it did. */
function causeOf(scheduled) {
  if (!scheduled) return 'not recorded';
  if (scheduled.ok) return null;
  if (scheduled.missed) return scheduled.deploy ? 'deploy' : 'busy';
  return 'failed';
}

function coveredResult({ vps, bucket }, scheduledDidIt) {
  const lost = (word) => word === 'no' || word.endsWith(' only');
  // A bucket that was not read, or not used, never makes a night bad.
  if (vps !== 'yes' && bucket !== 'yes' && bucket !== 'not read' && (lost(vps) || lost(bucket))) {
    return 'no copy left';
  }
  if (vps === 'yes' && lost(bucket)) return 'no copy in the bucket';
  return scheduledDidIt ? 'worked' : 'made good';
}

/** What a run that made no whole backup left: nothing, or its database or its images alone. */
function halfBackup(run, due, context) {
  if (!run || run.missed) return { vps: 'no', bucket: 'no' };
  const set = setOf(run, context.sets);
  return {
    vps: copyWord(set?.vps, { time: due, others: [] }),
    bucket: bucketWord({ run, set, time: due }, context),
  };
}

/** One due time's row. `window` holds its runs and the loose sets stamped in it. */
function judge(window, context) {
  const { due, open, runs, running } = window;
  const scheduled = runs.findLast((r) => r.scheduled);
  const cause = causeOf(scheduled);
  const backup = wholeBackup(window, context.sets);
  const row = { due: iso(due), cause, at: null, bytes: null };
  if (backup) {
    const copies = { vps: vpsWord(backup, context), bucket: bucketWord(backup, context) };
    // A whole set in a window with no record at all: a backup is there, and nothing says it failed.
    const lostRecord = !backup.run && runs.length === 0 && !backup.set.restore;
    const place = [backup.set?.vps, backup.set?.bucket].find((p) => p && holdsAny(p));
    return {
      ...row,
      cause: uploadFailed(backup) ? 'upload' : cause,
      result: coveredResult(copies, cause === null || lostRecord),
      at: iso(backup.end),
      ...copies,
      bytes: place?.bytes ?? null,
    };
  }
  const half = halfBackup(scheduled, due, context);
  if (running) return { ...row, result: 'running now', ...half };
  if (scheduled) return { ...row, result: scheduled.missed ? 'missed' : 'failed', ...half };
  return { ...row, result: open ? 'not run yet' : 'not run', ...half };
}

function keptOf(sets, place) {
  const held = sets.filter((s) => holdsAny(s[place]));
  return { sets: held.length, bytes: held.reduce((sum, s) => sum + s[place].bytes, 0) };
}

/** The sets no backup run made, each marked when a restore made it as its safety copy. */
function looseSets(answer, runs, sets) {
  const made = new Set(runs.map((run) => setOf(run, sets)));
  const restores = list(answer.history)
    .filter((r) => r.kind === 'restore')
    .map((record) => ({ record }));
  return sets
    .filter((set) => !made.has(set) && (isWhole(set.vps) || isWhole(set.bucket)))
    .map((set) => ({ ...set, restore: restores.some((r) => setOf(r, [set])) }));
}

function scheduleOf(answer) {
  try {
    return isObject(answer.schedule) && typeof answer.schedule.enabled === 'boolean'
      ? normalizeBackupSchedule(answer.schedule)
      : null;
  } catch {
    return null;
  }
}

/** A row per due time, each judged on what happened before the next one. */
function rowsOf({ answer, schedule, runs, sets, now }, context) {
  // A record the runner could not read is no record of a night that did not run.
  if (answer.historyRead === 'failed') return [];
  const loose = looseSets(answer, runs, sets);
  const times = dueTimes({ schedule, runs, full: answer.historyFull === true, now });
  const runningAt = isObject(answer.running) ? ms(answer.running.startedAt) : Number.NaN;
  return times.map((due, i) => {
    const end = times[i - 1] ?? Number.POSITIVE_INFINITY;
    const inside = (t) => t >= due && t < end;
    const window = {
      due,
      open: i === 0 && schedule.enabled,
      runs: runs.filter((r) => inside(r.time)),
      loose: loose.filter((s) => inside(s.time)),
      running: inside(runningAt),
    };
    return judge(window, context);
  });
}

/** The last recorded backup's own result, for the Overview's word (ruling 1605). */
function lastResult(runs, context) {
  if (!runs.length) return null;
  const last = runs.reduce((a, b) => (a.start > b.start ? a : b));
  const window = { due: last.time, open: false, runs: [{ ...last, scheduled: true }], loose: [] };
  return judge(window, context).result;
}

/** The door's `backup-history` answer as the snapshot's `backupNights`, or `{ read: 'failed' }`. */
export function backupNightsPart(answer) {
  const now = isObject(answer) ? ms(answer.generatedAt) : Number.NaN;
  const schedule = Number.isFinite(now) ? scheduleOf(answer) : null;
  if (!schedule) return FAILED;
  const cloud = {
    configured: answer.cloudConfigured === true,
    read: oneOf(['ok', 'failed', 'off'], answer.cloudRead),
  };
  const runs = runsOf(answer);
  const sets = setsOf(answer, runs);
  const context = { sets, cloud };
  return {
    read: 'ok',
    readAt: iso(now),
    historyRead: oneOf(['ok', 'none', 'failed'], answer.historyRead),
    cloudRead: cloud.read,
    schedule: {
      enabled: schedule.enabled,
      frequency: schedule.frequency,
      nextRunAt: iso(ms(answer.nextRunAt)),
      keepsVps: schedule.retentionCountLocal,
      keepsBucket: schedule.retentionCountCloud,
      since: iso(ms(schedule.timingSince)),
    },
    kept: { vps: keptOf(sets, 'vps'), bucket: cloud.read === 'ok' ? keptOf(sets, 'bucket') : null },
    due: rowsOf({ answer, schedule, runs, sets, now }, context),
    last: lastResult(runs, context),
  };
}
