/**
 * The uptime feed (ops dashboard spec, slice 3c, ruling 1032): the operator's public UptimeRobot
 * status page answers its monitors as JSON, with no key, at
 * `stats.uptimerobot.com/api/getMonitorList/<page id>?page=1`. The morning run reads it so the
 * dashboard draws its own Uptime page: a Claude page cannot frame that site or fetch from it.
 *
 * The page id is not in the repo (it is public): the run's task prompt names it, and the run hands
 * it to the builder as `MYCLASH_UPTIME_PAGE` (SKILL.md §9). No id, no call: `off`.
 *
 * `dashboard-snapshot.mjs` runs it beside the outside view, through the cloud's proxy, and copies
 * the answer field by field (`uptimePart`). It never throws and prints nothing: a feed that fails
 * is `failed`, a figure on the page, and none of its text reaches the run's model.
 */

export const FEED_TIMEOUT_MS = 10_000;
/** The whole call's limit, the body included, as `guardedOutsideView` has one. */
export const FEED_DEADLINE_MS = 15_000;
export const FEED_MAX_BYTES = 1_000_000;
const PAGE_ID = /^[A-Za-z0-9]{6,20}$/u;

/** The feed's address for a status page id, or null when the id is not one. */
export function feedUrl(pageId) {
  return typeof pageId === 'string' && PAGE_ID.test(pageId)
    ? `https://stats.uptimerobot.com/api/getMonitorList/${pageId}?page=1`
    : null;
}

/** One `GET`: no redirect followed, no cookie, no key; its parsed answer, or `failed`. */
export async function readFeed(url, fetchImpl = fetch, deadlineMs = FEED_DEADLINE_MS) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve('failed'), deadlineMs);
    timer.unref?.();
  });
  const call = (async () => {
    const res = await fetchImpl(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
      headers: { 'user-agent': 'myclash-ops-dashboard' },
    });
    if (res.status !== 200) return 'failed';
    // A size the answer declares is refused before its body is read; the body is counted too.
    if (Number(res.headers?.get?.('content-length')) > FEED_MAX_BYTES) return 'failed';
    const body = await res.text();
    if (Buffer.byteLength(body) > FEED_MAX_BYTES) return 'failed';
    const feed = JSON.parse(body);
    // Only an object is a feed: a body that is a bare word must never read as `off` or `failed`.
    return isObject(feed) ? feed : 'failed';
  })().catch(() => 'failed');
  try {
    return await Promise.race([call, late]);
  } finally {
    clearTimeout(timer);
  }
}

const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u;
const DOWN_AT = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/u;
const OFFSET = /^[+-]\d{2}:\d{2}$/u;
const WORD = /^[A-Za-z0-9_.-]{1,40}$/u;
const MONITORS = 30;
const DAYS = 90;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const word = (v) => (typeof v === 'string' && WORD.test(v) ? v : null);

/** A percentage the feed writes as text (`"99.988"`): a number from 0 to 100, else null. */
function percent(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/** A down time (`YYYY-MM-DD HH:MM:SS` in the status page's zone) as ISO with that offset. */
function downAt(date, offset) {
  const m = typeof date === 'string' ? DOWN_AT.exec(date) : null;
  return m && typeof offset === 'string' && OFFSET.test(offset) ? `${m[1]}T${m[2]}${offset}` : null;
}

function monitorRow(m, offset) {
  const down = isObject(m?.lastDowntime) ? m.lastDowntime : null;
  return {
    name: text(m?.name, 80),
    type: text(m?.type, 30),
    status: word(m?.statusClass),
    ratio30: percent(m?.['30dRatio']?.ratio),
    ratio90: percent(m?.['90dRatio']?.ratio),
    lastDown: down && {
      at: downAt(down.date, offset),
      seconds: num(down.duration),
      reason: text(down.reason, 80),
    },
    days: (Array.isArray(m?.dailyRatios) ? m.dailyRatios : []).slice(-DAYS).map((d) => ({
      date: typeof d?.date === 'string' && DAY.test(d.date) ? d.date : null,
      ratio: percent(d?.ratio),
      color: word(d?.color),
    })),
  };
}

/**
 * The snapshot's `uptime` part, built field by field as the builder's other parts are: only the
 * fields named here pass (no monitor id, no address, no group). `off` when the run was given no
 * page; `failed` with no answer, or one that is not `ok`.
 */
export function uptimePart(feed, checkedAt) {
  if (feed === 'off') return { read: 'off' };
  if (!isObject(feed) || feed.status !== 'ok' || !Array.isArray(feed.data)) {
    return { read: 'failed' };
  }
  const counts =
    isObject(feed.statistics) && isObject(feed.statistics.counts) ? feed.statistics.counts : {};
  return {
    read: 'ok',
    checkedAt,
    counts: {
      up: num(counts.up),
      down: num(counts.down),
      paused: num(counts.paused),
      total: num(counts.total),
    },
    monitors: feed.data.slice(0, MONITORS).map((m) => monitorRow(m, feed.psp?.timezone)),
  };
}

/** The run's feed: `off` with no page id, `failed` for an id that is not one, else the answer. */
export async function uptimeFeed(env, fetchImpl = fetch) {
  const pageId = env.MYCLASH_UPTIME_PAGE;
  if (!pageId) return 'off';
  const url = feedUrl(pageId);
  return url ? readFeed(url, fetchImpl) : 'failed';
}
