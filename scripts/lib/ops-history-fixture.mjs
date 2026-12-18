/**
 * A made-up week of the monitor's readings, as the door's `health-history` answers it (ops
 * dashboard slice 4). Every figure is plausible and invented: no real reading of the server.
 */

/** The server's default alert limits (`DEFAULT_ALERT_SETTINGS`), the eight the door passes. */
export const LIMITS = Object.freeze({
  diskWarnPct: 80,
  diskCritPct: 90,
  connWarnPct: 70,
  connCritPct: 90,
  redisWarnPct: 75,
  redisCritPct: 90,
  queueBacklogWarn: 500,
  queueBacklogCrit: 2000,
});

const HOUR = 3_600_000;

/**
 * Readings every `everyMin` minutes for `days` days from `start`. `disk(h)` gives the disk % at
 * `h` hours after the start; `gaps` lists hour indexes with no reading; `jam` puts `waiting`
 * jobs and a `warning` status in the last reading of hour `jam.hour`; `tweak(sample, h)` may
 * change any reading.
 */
export function historyAnswer({
  start = '2026-12-11T05:00:00.000Z',
  days = 7,
  everyMin = 15,
  disk = (h) => 70 + (1.4 * h) / 24,
  gaps = [],
  jam = null,
  tweak = () => {},
  limits = LIMITS,
} = {}) {
  const t0 = Date.parse(start);
  const samples = [];
  for (let m = 0; m < days * 24 * 60; m += everyMin) {
    const h = m / 60;
    if (gaps.includes(Math.floor(h))) continue;
    const sample = {
      sampledAt: new Date(t0 + m * 60_000).toISOString(),
      overall: 'healthy',
      connInUse: 18,
      connMax: 100,
      dbSizeBytes: Math.round(4.2e9 + (120e6 * h) / 24),
      longestQuerySeconds: 0.4,
      cacheHitRatio: 0.998,
      redisUsedBytes: 210e6,
      redisMaxBytes: 512e6,
      queueWaiting: 0,
      queueFailed: 0,
      diskUsePct: disk(h),
    };
    if (jam && Math.floor(h) === jam.hour && m + everyMin > (jam.hour + 1) * 60 - 1) {
      Object.assign(sample, { queueWaiting: jam.waiting, overall: 'warning' });
    }
    tweak(sample, h);
    samples.push(sample);
  }
  return { since: new Date(t0 - HOUR).toISOString(), samples, limits: { ...limits } };
}

/** The standard week: the disk rising 1.4 % a day from 70 %, a 3-hour gap, a jam at hour 70. */
export const WEEK = historyAnswer({ gaps: [100, 101, 102], jam: { hour: 70, waiting: 412 } });
