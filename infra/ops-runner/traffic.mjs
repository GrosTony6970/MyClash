/**
 * The Web traffic page's reading, once a minute (ops dashboard spec, slice 8). `server.mjs` starts it
 * and routes `GET /traffic` and `GET /traffic/now` here; the API's door copies the first answer field
 * by field again (`mask-traffic.ts`), the worker's 5-minute check asks the second.
 *
 * Its log lines are fixed sentences: no address, no router and no error text.
 */
import { addMinute, openStrain, readBook, saveBook } from './traffic-book.mjs';
import { countsBetween, parseMetrics } from './traffic-counts.mjs';
import { WINDOW } from './traffic-strain.mjs';

const MINUTE = 60_000;
/** Traefik's internal entrypoint, on the stack's own network. */
const METRICS_URL = 'http://traefik:8080/metrics';
const METRICS_TIMEOUT_MS = 5_000;

export async function readTraefik() {
  const answer = await fetch(METRICS_URL, { signal: AbortSignal.timeout(METRICS_TIMEOUT_MS) });
  if (!answer.ok) throw new Error('traefik did not answer');
  return parseMetrics(await answer.text());
}

/** Says when a part stops being read, and when it is read again: once, not every minute. */
function voice(warn) {
  const failing = new Set();
  return (part, ok) => {
    if (ok === !failing.has(part)) return;
    if (ok) failing.delete(part);
    else failing.add(part);
    warn(ok ? `${part}: read again` : `${part}: not read`);
  };
}

/**
 * Whether a restore of this runner, or a deploy, runs now. A `restore.sh` started by hand on the server
 * is neither, and counts.
 */
export async function jobRuns(operations, deployRunning) {
  const restore = [...operations].some((op) => op.kind === 'restore' && op.status === 'running');
  return restore || (await deployRunning());
}

/** Reads one minute, each part on its own (`traffic-strain.mjs` says what a minute is). */
function minuteReader({ readMetrics, readLoad, marked, say }) {
  let last = null;
  let first = true;
  /** A deploy or a restore ran since the last minute that was read whole and clear of it. */
  let tail = false;

  /**
   * The requests since the last good reading. After more than 10 minutes without one, what came in
   * between is unknown: this reading is only a new start.
   */
  function sitesSince(series, slot) {
    if (!series) return null;
    const before = last;
    last = { slot, series };
    return before && slot - before.slot <= WINDOW ? countsBetween(before.series, series) : null;
  }

  return async (slot) => {
    const [series, load, busy] = await Promise.all([
      readMetrics().catch(() => null),
      readLoad().catch(() => ({ cpu: null, memory: null, containers: null })),
      marked(),
    ]);
    say('the counts of Traefik', series !== null);
    say('the memory of the server', load.memory !== null);
    // The first reading has nothing to compare with.
    say('the containers', load.containers !== null || first);
    first = false;
    // The answer is of this instant, at the end of the minute: a job that ended in it ran in it too.
    // And the requests of minutes that Traefik did not answer come with this one.
    const during = busy || tail;
    tail = busy || (tail && series === null);
    return { slot, marked: during, ...load, sites: sitesSince(series, slot) };
  };
}

/** At the start of every minute, whatever the last one took. */
function everyMinute(tick, now) {
  const again = () => void tick().finally(() => everyMinute(tick, now));
  setTimeout(again, MINUTE - (now() % MINUTE)).unref();
}

/**
 * @param {object} deps `readMetrics`: Traefik's counters; `readLoad`: the last minute's load
 *   (`createLoadReader`); `marked`: whether a deploy or a restore runs; `warn`: one log line.
 */
export function createTraffic({
  rootDir,
  readMetrics = readTraefik,
  readLoad,
  marked,
  timeZone = 'Europe/Paris',
  now = Date.now,
  warn = () => {},
}) {
  const book = readBook(rootDir, warn);
  const say = voice(warn);
  const readMinute = minuteReader({ readMetrics, readLoad, marked, say });
  let minutes = [];
  let working = false;
  /** The minute that just ended: it is what a reading made now tells of. */
  const slotNow = () => Math.floor(now() / MINUTE) - 1;

  /** Never throws. One at a time, and one per minute: a slow one is not doubled. */
  async function tick() {
    const slot = slotNow();
    if (working || slot <= (minutes.at(-1)?.slot ?? 0)) return;
    working = true;
    try {
      const minute = await readMinute(slot);
      minutes = [...minutes, minute].filter((one) => one.slot > slot - WINDOW);
      addMinute(await book, minutes, minute, timeZone);
      const saved = await saveBook(rootDir, await book).then(
        () => true,
        () => false,
      );
      say('its file', saved);
    } catch {
      warn('this minute was not counted');
    } finally {
      working = false;
    }
  }

  const dated = (answer) => ({ generatedAt: new Date(now()).toISOString(), ...answer });
  return {
    tick,
    start: () => everyMinute(tick, now),
    answer: async () => {
      const { since, hours, days, strains } = await book;
      return dated({ since, hours, days, strains });
    },
    now: async () => dated({ strain: openStrain(await book, slotNow()) }),
  };
}
