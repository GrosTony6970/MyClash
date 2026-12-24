/**
 * When the server is strained (ops dashboard spec, slice 8, ruling 1639), from the last 10 minutes.
 * The limits are first guesses: nobody had measured a real Event when they were chosen.
 *
 * A minute is `{ slot, marked, cpu, memory, sites, containers }`: `slot` its number since 1970,
 * `marked` when a deploy or a restore ran, and null for each part that was not read.
 */

export const LIMITS = Object.freeze({
  processorPercent: 85,
  memoryPercent: 90,
  slowPercent: 5,
  errorPercent: 2,
  /** Under this many in 10 minutes a share says nothing: about twice the rate at rest. */
  enoughRequests: 500,
});
export const WINDOW = 10;
/**
 * A server at its limit is the one that misses a reading: that must not silence the alarm. But the
 * first of the 10 minutes must be read, or 8 would do for a runner that has just started.
 */
const MAY_MISS = 2;

/** The minutes of the window that ends at `slot`; null when a deploy or a restore ran in it. */
function windowOf(minutes, slot) {
  const rows = minutes.filter((one) => one.slot > slot - WINDOW && one.slot <= slot);
  return rows.some((one) => one.marked) ? null : rows;
}
const readIn = (rows, key) => rows.map((one) => one[key]).filter((value) => value !== null);
const enough = (values) => values.length >= WINDOW - MAY_MISS;
/** What was read of `key` in the window that ends at `slot`, or null: not enough of it. */
function wholeOf(rows, key, slot) {
  const first = rows.find((one) => one.slot === slot - WINDOW + 1);
  const values = readIn(rows, key);
  return first && first[key] !== null && enough(values) ? values : null;
}

/** The requests of every site together over the window, or null: too few minutes read. */
function totalOf(rows, slot) {
  const read = wholeOf(rows, 'sites', slot);
  if (!read) return null;
  const all = read.flatMap((sites) => Object.values(sites));
  const sum = (figure) => all.reduce((total, one) => total + one[figure], 0);
  return { requests: sum('requests'), gets: sum('gets'), slow: sum('slow'), errors: sum('errors') };
}
const over = (part, whole, percent) =>
  whole >= LIMITS.enoughRequests && part * 100 > percent * whole;

/** Why the 10 minutes that end at `slot` were a strain, each reason on its own; empty: they were not. */
export function strainOf(minutes, slot) {
  const rows = windowOf(minutes, slot);
  if (!rows) return [];
  const always = (key, limit) => {
    const values = wholeOf(rows, key, slot);
    return values !== null && values.every((value) => value > limit);
  };
  const total = totalOf(rows, slot);
  return [
    always('cpu', LIMITS.processorPercent) && 'processor',
    always('memory', LIMITS.memoryPercent) && 'memory',
    total && over(total.slow, total.gets, LIMITS.slowPercent) && 'slow',
    total && over(total.errors, total.requests, LIMITS.errorPercent) && 'errors',
  ].filter(Boolean);
}

/**
 * The container that stayed closest to its own limit through the 10 minutes, `percent` the least it
 * used in any of them; or null.
 */
export function sustained(minutes, slot) {
  const rows = windowOf(minutes, slot);
  if (!rows) return null;
  const byService = new Map();
  for (const one of readIn(rows, 'containers').flat())
    byService.set(one.service, [...(byService.get(one.service) ?? []), one]);
  const stayed = [...byService.values()].filter(enough).map((list) => ({
    service: list[0].service,
    percent: Math.min(...list.map((one) => one.percent)),
    processors: list.at(-1).processors,
  }));
  return stayed.sort((a, b) => b.percent - a.percent)[0] ?? null;
}
