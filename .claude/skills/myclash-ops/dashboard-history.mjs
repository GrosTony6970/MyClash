/**
 * The dashboard's History (ops dashboard spec, slice 4, ruling 1028): the door's `health-history`
 * answer, bucketed into UTC hours. One row per hour that holds a reading, oldest first; each
 * figure is the hour's worst (the highest; the lowest for the cache hit), its status the worst in
 * the server's own order (`RANK`, `apps/api/src/modules/admin/runtime-health/status.ts`), and the
 * two ceilings (the connection maximum, Redis's maximum) the hour's last reading: a ceiling has
 * no worse side. An hour with no reading has no row, so a gap reads as a gap.
 *
 * Hours are UTC on purpose: across the October change one Paris hour is two UTC hours, and the
 * page labels them in Paris. Built field by field, as `dashboard-snapshot.mjs` is: a field the
 * door adds later never reaches the page, and of the alert settings only the eight limits pass.
 */

const FAILED = Object.freeze({ read: 'failed' });
const HOUR = 3_600_000;
const RANK = { healthy: 0, unavailable: 1, warning: 2, critical: 3 };
const HIGHEST = [
  'diskUsePct',
  'dbSizeBytes',
  'connInUse',
  'redisUsedBytes',
  'queueWaiting',
  'queueFailed',
  'longestQuerySeconds',
];
const LOWEST = ['cacheHitRatio'];
const LAST = ['connMax', 'redisMaxBytes'];
const LIMITS = [
  'diskWarnPct',
  'diskCritPct',
  'connWarnPct',
  'connCritPct',
  'redisWarnPct',
  'redisCritPct',
  'queueBacklogWarn',
  'queueBacklogCrit',
];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const status = (v) => (Object.hasOwn(RANK, v) ? v : 'unavailable');
const instant = (v) => (typeof v === 'string' ? Date.parse(v) : Number.NaN);

/** The hour's row from its readings, in time order. */
function hourRow(start, readings) {
  const values = (key) => readings.map((r) => amount(r[key])).filter((v) => v !== null);
  const pick = (key, choose) => (values(key).length ? choose(...values(key)) : null);
  const row = {
    hour: new Date(start).toISOString(),
    readings: readings.length,
    overall: readings
      .map((r) => status(r.overall))
      .reduce((worst, s) => (RANK[s] > RANK[worst] ? s : worst), 'healthy'),
  };
  for (const key of HIGHEST) row[key] = pick(key, Math.max);
  for (const key of LOWEST) row[key] = pick(key, Math.min);
  for (const key of LAST) row[key] = values(key).at(-1) ?? null;
  return row;
}

/** The door's history answer as the snapshot's `history`, or `{ read: 'failed' }`. */
export function historyPart(answer) {
  if (!isObject(answer) || !Array.isArray(answer.samples)) return FAILED;
  const byHour = new Map();
  const timed = answer.samples
    .filter(isObject)
    .map((s) => ({ s, t: instant(s.sampledAt) }))
    .filter(({ t }) => Number.isFinite(t))
    .sort((a, b) => a.t - b.t);
  for (const { s, t } of timed) {
    const start = Math.floor(t / HOUR) * HOUR;
    if (!byHour.has(start)) byHour.set(start, []);
    byHour.get(start).push(s);
  }
  const limits = isObject(answer.limits) ? answer.limits : {};
  return {
    read: 'ok',
    since: Number.isFinite(instant(answer.since))
      ? new Date(instant(answer.since)).toISOString()
      : null,
    limits: Object.fromEntries(LIMITS.map((k) => [k, amount(limits[k])])),
    hours: [...byHour].map(([start, readings]) => hourRow(start, readings)),
  };
}
