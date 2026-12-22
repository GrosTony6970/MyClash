/**
 * Made-up nights of backups, as the door's `backup-history` answers them (ops dashboard spec, slice
 * 5). A daily schedule at 03:00 UTC, read on 22 December at 05:05 UTC; `night(day)` is what the
 * runner records of a good one, `set(day)` the files it left.
 */
const two = (n) => String(n).padStart(2, '0');
export const at = (day, time = '03:00:00.000') => `2026-12-${two(day)}T${time}Z`;
const stampOf = (iso) => `${iso.slice(0, 19).replace(/[-:]/gu, '')}Z`;

export const SCHEDULE = {
  enabled: true,
  frequency: 'daily',
  hourUtc: 3,
  minuteUtc: 0,
  dayOfWeek: 1,
  dayOfMonth: 1,
  retentionCountLocal: 14,
  retentionCountCloud: 60,
  timingSince: '2026-11-01T10:00:00.000Z',
};

/** The scheduled backup of `day`: started half a second after its slot, over 12 seconds later. */
export const night = (day, extra = {}) => ({
  kind: 'backup',
  status: 'success',
  scheduled: true,
  startedAt: at(day, '03:00:00.500'),
  finishedAt: at(day, '03:00:12.000'),
  dueAt: at(day),
  bucketUsed: true,
  code: null,
  ...extra,
});
/** A backup started by hand (or by the ops agent) on `day` at `time`, one minute long. */
export const byHand = (day, time = '05:06', extra = {}) =>
  night(day, {
    scheduled: false,
    startedAt: at(day, `${time}:00.500`),
    finishedAt: at(day, `${time}:59.000`),
    dueAt: null,
    ...extra,
  });
/** A night that never started: its record spans the day, to the next slot. */
export const missed = (day, code = 'scheduled_backup_missed') =>
  night(day, {
    status: 'failed',
    startedAt: at(day),
    finishedAt: at(day + 1, '03:00:10.000'),
    code,
  });

const WHOLE = { database: true, images: true, bytes: 6_400_000 };
export const NONE = { database: false, images: false, bytes: 0 };
export const DATABASE = { database: true, images: false, bytes: 6_000_000 };
/** The files of the backup that started on `day` at `time`, whole in both places. */
export const set = (day, extra = {}, time = '03:00:00') => ({
  timestamp: stampOf(at(day, `${time}.000`)),
  vps: WHOLE,
  bucket: WHOLE,
  ...extra,
});

const FIRST = 13;
const LAST = 22;
const days = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i);
/**
 * Ten good nights, 13 to 22 December. `runs` and `sets` replace a day's: a day given `[]` has none.
 */
export function backupsAnswer({ runs = {}, sets = {}, ...extra } = {}) {
  return {
    generatedAt: at(LAST, '05:05:00.000'),
    schedule: { ...SCHEDULE, timingSince: at(FIRST - 1, '10:00:00.000') },
    nextRunAt: at(LAST + 1),
    history: days.flatMap((d) => runs[d] ?? [night(d)]).reverse(),
    historyFull: false,
    historyRead: 'ok',
    running: null,
    cloudConfigured: true,
    cloudRead: 'ok',
    sets: days.flatMap((d) => sets[d] ?? [set(d)]).reverse(),
    ...extra,
  };
}
