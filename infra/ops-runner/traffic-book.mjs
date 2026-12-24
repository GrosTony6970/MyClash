/**
 * What the Web traffic page remembers (ops dashboard spec, slice 8, rulings 1636, 1637): 8 days by
 * hour, a year by day, and the strains of that year, in `data/traffic.json`. The operator's usual
 * wipe takes the database and leaves this file. Numbers, times and our own services' names only.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SITES, noCounts } from './traffic-counts.mjs';
import { WINDOW, strainOf, sustained } from './traffic-strain.mjs';

const VERSION = 1;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const KEEP_HOURS = 8 * DAY;
const KEEP_DAYS = 366 * DAY;
/** A strain is over after this many minutes without it. */
export const CALM_MINUTES = 30;

const iso = (ms) => new Date(ms).toISOString();
const highest = (a, b) => (a === null || b === null ? (a ?? b) : Math.max(a, b));

export const emptyBook = () => ({
  version: VERSION,
  since: null,
  hours: [],
  days: [],
  strains: [],
});

const newHour = (hour) => ({
  hour,
  read: 0,
  marked: 0,
  cpu: null,
  memory: null,
  nearest: null,
  sites: Object.fromEntries(SITES.map((site) => [site, noCounts()])),
});
const newDay = (day) => ({
  day,
  read: 0,
  ...noCounts(),
  peakHour: null,
  peakRequests: 0,
  cpu: null,
  memory: null,
});

/** The last row when it is this one, or a new one after it. */
function rowOf(list, key, value, make) {
  if (list.at(-1)?.[key] !== value) list.push(make(value));
  return list.at(-1);
}

const formats = new Map();
/** `2026-12-19`, in the server's time zone. */
function dayOf(ms, timeZone) {
  if (!formats.has(timeZone))
    formats.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }));
  return formats.get(timeZone).format(ms);
}

function addCounts(hour, day, sites) {
  hour.read += 1;
  day.read += 1;
  for (const site of SITES)
    for (const figure of Object.keys(noCounts())) {
      hour.sites[site][figure] += sites[site][figure];
      day[figure] += sites[site][figure];
    }
  const requests = SITES.reduce((sum, site) => sum + hour.sites[site].requests, 0);
  if (requests > day.peakRequests)
    Object.assign(day, { peakHour: hour.hour, peakRequests: requests });
}

function addStrain(strains, slot, reasons) {
  const from = slot - WINDOW + 1;
  const last = strains.at(-1);
  const lastEnd = last ? Date.parse(last.to) / MINUTE : Number.NEGATIVE_INFINITY;
  if (from - lastEnd >= CALM_MINUTES) {
    strains.push({
      from: iso(from * MINUTE),
      to: iso((slot + 1) * MINUTE),
      minutes: WINDOW,
      reasons,
    });
    return;
  }
  last.minutes += slot + 1 - Math.max(from, lastEnd);
  last.to = iso((slot + 1) * MINUTE);
  last.reasons = [...new Set([...last.reasons, ...reasons])];
}

/**
 * Writes one minute in the book. `minutes` holds the last ones, this one included. A minute of a deploy
 * or a restore counts its requests, and leaves no processor and no memory figure.
 */
export function addMinute(book, minutes, minute, timeZone) {
  const at = minute.slot * MINUTE;
  if (minute.sites === null && minute.cpu === null && minute.memory === null) return;
  book.since ??= iso(at);
  const hour = rowOf(book.hours, 'hour', iso(Math.floor(at / HOUR) * HOUR), newHour);
  const day = rowOf(book.days, 'day', dayOf(at, timeZone), newDay);
  if (minute.sites) addCounts(hour, day, minute.sites);
  if (minute.marked) hour.marked += 1;
  else
    for (const row of [hour, day]) {
      row.cpu = highest(row.cpu, minute.cpu);
      row.memory = highest(row.memory, minute.memory);
    }
  const near = sustained(minutes, minute.slot);
  if (near && near.percent > (hour.nearest?.percent ?? 0)) hour.nearest = near;
  const reasons = strainOf(minutes, minute.slot);
  if (reasons.length > 0) addStrain(book.strains, minute.slot, reasons);

  book.hours = book.hours.filter((row) => Date.parse(row.hour) > at - KEEP_HOURS);
  book.days = book.days.filter((row) => Date.parse(row.day) > at - KEEP_DAYS);
  book.strains = book.strains.filter((row) => Date.parse(row.to) > at - KEEP_DAYS);
}

/** The strain that is not over at `slot`, or null. */
export function openStrain(book, slot) {
  const last = book.strains.at(-1);
  return last && slot + 1 - Date.parse(last.to) / MINUTE < CALM_MINUTES ? last : null;
}

export const bookPath = (rootDir) => path.join(rootDir, 'data', 'traffic.json');

/** Where a file that could not be read waits: a year of days is worth a look by hand. */
export const asidePath = (rootDir) => path.join(rootDir, 'data', 'traffic.unread.json');

/** The book, or an empty one when there is none yet. One that cannot be read is said, and put aside. */
export async function readBook(rootDir, warn) {
  let text;
  try {
    text = await readFile(bookPath(rootDir), 'utf8');
  } catch (error) {
    return error?.code === 'ENOENT' ? emptyBook() : startAgain(rootDir, warn);
  }
  try {
    const book = JSON.parse(text);
    const whole = ['hours', 'days', 'strains'].every((key) => Array.isArray(book[key]));
    if (book.version === VERSION && whole) return book;
  } catch {
    // Put aside below, as a file of another shape is.
  }
  return startAgain(rootDir, warn);
}

async function startAgain(rootDir, warn) {
  const kept = await rename(bookPath(rootDir), asidePath(rootDir)).then(
    () => true,
    () => false,
  );
  warn(
    `its file could not be read, ${kept ? 'and was put aside' : 'nor put aside'}: counting starts again`,
  );
  return emptyBook();
}

/** Written aside, then renamed: a runner stopped in the middle leaves the last whole one. */
export async function saveBook(rootDir, book) {
  const file = bookPath(rootDir);
  const draft = `${file}.${process.pid}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(draft, `${JSON.stringify(book)}\n`, 'utf8');
  await rename(draft, file);
}
