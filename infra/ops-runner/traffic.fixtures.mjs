/** Minutes for the Web traffic tests (ops dashboard slice 8). */
import { SITES, noCounts } from './traffic-counts.mjs';

export const MINUTE = 60_000;
/** Saturday 19 December 2026, 10:30 in Paris. */
export const SLOT = Date.parse('2026-12-19T09:30:00.000Z') / MINUTE;
export const isoOf = (slot) => new Date(slot * MINUTE).toISOString();

/** The counts of a minute: everything on the public site. */
export const sites = (requests, { gets = requests, slow = 0, errors = 0 } = {}) => ({
  ...Object.fromEntries(SITES.map((site) => [site, noCounts()])),
  public: { requests, gets, slow, errors },
});
export const calm = (slot, more = {}) => ({
  slot,
  marked: false,
  cpu: 20,
  memory: 40,
  sites: sites(100),
  containers: [{ service: 'web-public', percent: 30, processors: 1 }],
  ...more,
});
/** `n` minutes that end at `slot`, each `calm` with `more` (or `more(i)`). */
export const run = (slot, n, more = {}) =>
  Array.from({ length: n }, (_, i) =>
    calm(slot - n + 1 + i, typeof more === 'function' ? more(i) : more),
  );
