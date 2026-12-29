/**
 * How many requests each site had, from Traefik's own counters (ops dashboard spec, slice 8, ruling
 * 1637). Requests, never people. A router's name stays in here: what leaves is a site of `SITES`.
 *
 * Only the entrypoint `websecure` counts: the redirect from port 80 is asked again as HTTPS. A websocket,
 * a live page's open line, is no request. An event stream is one (ruling 1641): Claude's connector asks
 * for it on each call. It may stay open for hours, so it is never a slow answer.
 */

export const SITES = Object.freeze(['public', 'api', 'admin', 'staff', 'marketing', 'other']);

const API_ROUTERS = [
  'api',
  'admin-api',
  'public-api',
  'staff-api',
  'staff-auth',
  'staff-auth-admin',
  'auth',
  'auth-signup',
  'auth-oauth',
  'auth-oauth-register',
  'auth-discovery',
  'rest',
  'realtime',
  'realtime-api',
  'storage',
  'admin-storage',
];

/**
 * Where each router of the compose file counts (a test holds the two equal). `other` is worked out
 * from the entrypoint, so that what no router took is in it too.
 */
export const SITE_OF_ROUTER = Object.freeze({
  'myclash-public': 'public',
  'myclash-marketing': 'marketing',
  'myclash-admin': 'admin',
  'myclash-staff': 'staff',
  'myclash-admin-staff': 'staff',
  'myclash-staff-prefixed': 'staff',
  ...Object.fromEntries(API_ROUTERS.map((name) => [`myclash-${name}`, 'api'])),
  'myclash-studio': 'other',
  'myclash-traefik-dashboard': 'other',
});

const LINE =
  /^traefik_(entrypoint|router)_(requests_total|request_duration_seconds_bucket|request_duration_seconds_count)\{([^}]*)\} (\S+)$/u;
/** Always in a whole answer, a Traefik that served nothing yet included. */
const SENTINEL = /^traefik_config_reloads_total /mu;
const STARTED = /^process_start_time_seconds (\S+)$/mu;

const labelsOf = (text) =>
  Object.fromEntries([...text.matchAll(/(\w+)="([^"]*)"/gu)].map(([, key, value]) => [key, value]));

/** The site a line counts for, `entry` for the whole entrypoint, or null: not counted. */
function placeOf(kind, labels) {
  if (labels.protocol !== 'http' && labels.protocol !== 'sse') return null;
  if (kind === 'entrypoint') return labels.entrypoint === 'websecure' ? 'entry' : null;
  const site = SITE_OF_ROUTER[labels.router?.split('@')[0]];
  return site && site !== 'other' ? site : null;
}

/** What one more on this line adds: a slow answer is a `GET`, no event stream, over 1 second. */
function addsOf(figure, labels) {
  if (figure === 'requests_total')
    return labels.code?.startsWith('5') ? { requests: 1, errors: 1 } : { requests: 1 };
  if (labels.method !== 'GET' || labels.protocol === 'sse') return null;
  if (figure === 'request_duration_seconds_count') return { gets: 1, slow: 1 };
  return labels.le === '1' ? { slow: -1 } : null;
}

/**
 * Traefik's text as the counters we use, by line, and when it started. Throws on a text that is not
 * whole.
 * @returns {{ startedAt: number, series: Map<string, { place: string, adds: object, value: number }> }}
 */
export function parseMetrics(text) {
  const startedAt = Number(STARTED.exec(text)?.[1] ?? Number.NaN);
  if (!SENTINEL.test(text) || !text.endsWith('\n') || !Number.isFinite(startedAt))
    throw new Error('not Traefik’s counters');
  const series = new Map();
  for (const line of text.split('\n')) {
    const match = LINE.exec(line);
    if (!match) continue;
    const [, kind, figure, rawLabels, rawValue] = match;
    const labels = labelsOf(rawLabels);
    const place = placeOf(kind, labels);
    const adds = place && addsOf(figure, labels);
    const value = Number(rawValue);
    if (adds && Number.isFinite(value))
      series.set(`${kind} ${figure} ${rawLabels}`, { place, adds, value });
  }
  return { startedAt, series };
}

export const noCounts = () => ({ requests: 0, gets: 0, slow: 0, errors: 0 });

/**
 * The requests between two readings, by site. After a restart of Traefik every counter started again
 * from 0. So did one alone that is smaller, or that was not there: Traefik drops the counters of a
 * router whose container was away.
 */
export function countsBetween(before, after) {
  const known = before.startedAt === after.startedAt ? before.series : new Map();
  const places = Object.fromEntries(['entry', ...SITES].map((place) => [place, noCounts()]));
  for (const [key, { place, adds, value }] of after.series) {
    const was = known.get(key)?.value ?? 0;
    const grown = value >= was ? value - was : value;
    for (const [figure, sign] of Object.entries(adds)) places[place][figure] += sign * grown;
  }
  const { entry, ...sites } = places;
  for (const figure of Object.keys(entry)) {
    const placed = SITES.reduce((sum, site) => sum + sites[site][figure], 0);
    sites.other[figure] = entry[figure] - placed;
    // The two halves of one answer are not read at the same instant: never under 0.
    for (const site of SITES) sites[site][figure] = Math.max(0, sites[site][figure]);
  }
  return sites;
}
