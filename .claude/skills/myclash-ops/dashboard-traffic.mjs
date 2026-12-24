/**
 * How busy MyClash was, and whether the server coped (ops dashboard spec, slice 8, rulings 1633-1640):
 * the dashboard's Web traffic page, and the problem line of a strain in the ops email. Every sentence is
 * written here, once; `traffic-lines.mjs` prints the email's.
 *
 * It counts requests, never people: robots and the platform's own checks are in them, and the privacy
 * policy says that MyClash measures no audience (§2.7). A part that was not read is said, never a 0.
 */
import { LIMITS } from '../../../infra/ops-runner/traffic-strain.mjs';

const FAILED = Object.freeze({ read: 'failed' });
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WEEK_HOURS = 168;
/** A strain is news for this long: the daily run may start late. */
const NEWS_HOURS = 26;
/** The share of the week that must be read before the page says "coped": an evening of deploys may miss. */
const MOST = 0.9;
/** A strain whose last minute is this close to the reading still goes on. */
const GOES_ON_MS = 10 * MINUTE;

const SITE_NAMES = {
  public: 'Public site',
  api: 'API',
  admin: 'Admin',
  staff: 'Staff and scoring pad',
  marketing: 'Presentation site',
  other: 'Other',
};
const REASONS = {
  processor: `the processor stayed above ${LIMITS.processorPercent} %`,
  memory: `the memory stayed above ${LIMITS.memoryPercent} %`,
  slow: `more than ${LIMITS.slowPercent} % of the answers took over a second`,
  errors: `more than ${LIMITS.errorPercent} % of the requests ended in a server error`,
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObject) : []);
const paris = (options) => {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', ...options });
  return (time) => format.format(Date.parse(time));
};
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
const weekday = paris({ weekday: 'long' });
const clock = paris(CLOCK);
const date = paris({ day: 'numeric', month: 'short' });
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  dateStyle: 'short',
});
const dayKey = (ms) => dayFormat.format(ms);
/** Thousands apart with a narrow space, as the page writes them. */
const thousands = (n) => n.toLocaleString('en-GB').replaceAll(',', '\u202f');
const many = (n, one) => `${thousands(n)} ${one}${n === 1 ? '' : 's'}`;
/** `5 %`, `0.4 %`; null when nothing was asked. */
const percentOf = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const orNotRead = (value, words) => (value === null ? 'not read' : words(value));

const noCounts = () => ({ requests: 0, gets: 0, slow: 0, errors: 0 });
function addTo(total, counts) {
  for (const key of Object.keys(total)) total[key] += counts[key];
  return total;
}

const overlaps = (strain, start) =>
  Date.parse(strain.from) < start + HOUR && Date.parse(strain.to) > start;

/** One hour of the page: its requests are null when no minute of it was read. */
function hourRow(row, strains) {
  const total =
    row.read > 0 && row.sites ? Object.values(row.sites).reduce(addTo, noCounts()) : null;
  return {
    hour: row.hour,
    read: row.read,
    marked: row.marked,
    requests: total?.requests ?? null,
    slowPercent: total && percentOf(total.slow, total.gets),
    errors: total?.errors ?? null,
    cpu: row.cpu,
    memory: row.memory,
    strained: strains.some((strain) => overlaps(strain, Date.parse(row.hour))),
  };
}

/** The strained minutes of a day: a strain that went over midnight is in both. */
function minutesOn(day, strain) {
  const [from, to] = [Date.parse(strain.from), Date.parse(strain.to)];
  const days = [dayKey(from), dayKey(to - 1)];
  if (!days.includes(day)) return 0;
  if (days[0] === days[1]) return strain.minutes ?? 0;
  let minutes = 0;
  for (let at = from; at < to; at += MINUTE) if (dayKey(at) === day) minutes += 1;
  return minutes;
}

/** One day: its counts are null when no minute's requests were read. */
function dayRow({ read, slow, gets, requests, errors, peakRequests, ...day }, strains) {
  const counted = read > 0;
  return {
    ...day,
    requests: counted ? requests : null,
    errors: counted ? errors : null,
    peakRequests: counted ? peakRequests : null,
    slowPercent: percentOf(slow, gets),
    strained: strains.reduce((sum, strain) => sum + minutesOn(day.day, strain), 0),
  };
}

function siteRows(hours) {
  const read = hours.filter((row) => row.read > 0 && row.sites);
  return Object.entries(SITE_NAMES).map(([site, name]) => {
    const total = read.map((row) => row.sites[site]).reduce(addTo, noCounts());
    const { requests, errors } = total;
    return { site: name, requests, slowPercent: percentOf(total.slow, total.gets), errors };
  });
}

/** The container that came closest to its own limit in the week, when it was close. */
function nearestOf(hours) {
  const near = hours
    .filter((row) => row.nearest && row.nearest.percent > LIMITS.processorPercent)
    .sort((a, b) => b.nearest.percent - a.nearest.percent)[0];
  return near ? { ...near.nearest, hour: near.hour } : null;
}

const strainRow = ({ from, to, minutes, reasons, told }) => ({ from, to, minutes, reasons, told });

/** The snapshot's `traffic`: `{ read: 'failed' }`, or what the page shows. */
export function trafficPart(answer) {
  const at = Date.parse(isObject(answer) ? answer.generatedAt : '');
  if (!Number.isFinite(at) || answer.read !== 'ok') return FAILED;
  const strains = list(answer.strains).map(strainRow);
  const first = Math.floor(at / HOUR) * HOUR - (WEEK_HOURS - 1) * HOUR;
  const week = list(answer.hours).filter((row) => Date.parse(row.hour) >= first);
  const hours = week.map((row) => hourRow(row, strains));
  const counted = hours.filter((row) => row.requests !== null);
  return {
    read: 'ok',
    generatedAt: answer.generatedAt,
    since: answer.since,
    limits: LIMITS,
    hours,
    peak: counted.toSorted((a, b) => b.requests - a.requests)[0] ?? null,
    sites: counted.length ? siteRows(week) : [],
    days: list(answer.days).map((row) => dayRow(row, strains)),
    strains: strains.filter((strain) => Date.parse(strain.to) > first),
    nearest: nearestOf(week),
  };
}

const why = (reasons) => reasons.map((reason) => REASONS[reason]).join(', and ');
const strainedFor = ({ minutes }) =>
  minutes === null ? 'Strained' : `Strained for ${many(minutes, 'minute')}`;

/** The hours there were to read: 168, or fewer in the first week. */
const hoursDue = ({ since, generatedAt }) =>
  Math.min(WEEK_HOURS, Math.ceil((Date.parse(generatedAt) - Date.parse(since ?? '')) / HOUR));

/** The verdict of the whole week: green only when there was no strain at all, and it was looked at. */
function verdictOf(part) {
  const { strains, hours } = part;
  if (strains.length > 0) {
    const longest = strains.toSorted((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0))[0];
    const others = strains.length - 1;
    const more = others > 0 ? ` ${many(others, 'other strain')} in these 7 days.` : '';
    const when = `${weekday(longest.from)} at ${clock(longest.from)}`;
    return {
      tone: 'warn',
      verdict: `${strainedFor(longest)}, ${when}: ${why(longest.reasons)}.${more}`,
    };
  }
  const looked = hours.filter((row) => row.cpu !== null).length;
  if (looked === 0)
    return { tone: 'neutral', verdict: 'Not known: the load of the server was not read.' };
  const due = hoursDue(part);
  if (looked < due * MOST)
    return {
      tone: 'neutral',
      verdict: `No strain in the ${many(looked, 'hour')} that ${looked === 1 ? 'was' : 'were'} read, of ${due}.`,
    };
  return { tone: 'ok', verdict: 'The server coped.' };
}

const serviceName = (service) =>
  ({
    'web-public': 'public site',
    'web-admin': 'admin site',
    'web-staff': 'staff site',
    'web-marketing': 'presentation site',
    api: 'API',
    db: 'database',
    traefik: 'front door (Traefik)',
  })[service] ?? service;

/** The page's sentences. */
export function trafficWords(part) {
  const { peak, nearest, since, generatedAt } = part;
  const young = since && Date.parse(generatedAt) - Date.parse(since) < WEEK_HOURS * HOUR;
  return {
    lead: peak
      ? `Busiest hour: ${weekday(peak.hour)} at ${clock(peak.hour)}, ${many(peak.requests, 'request')}.`
      : 'No request was counted yet.',
    ...verdictOf(part),
    since: young ? `Counting since ${weekday(since)}, ${date(since)}, ${clock(since)}.` : '',
    nearest: nearest
      ? `The ${serviceName(nearest.service)} used ${nearest.percent} % of the ${many(nearest.processors, 'processor')} it may use for 10 minutes, ${weekday(nearest.hour)} after ${clock(nearest.hour)}. A bigger server alone would not help it.`
      : '',
  };
}

/** The figures of the busiest hour a strain went through. */
function figuresOf(strain, hours) {
  const hour = hours
    .filter((row) => overlaps(strain, Date.parse(row.hour)))
    .sort((a, b) => (b.requests ?? 0) - (a.requests ?? 0))[0];
  if (!hour) return 'Its figures were not read.';
  const percent = (value) => `${value} %`;
  return `In the hour of ${clock(hour.hour)}: ${orNotRead(hour.requests, (n) => many(n, 'request'))}, processor ${orNotRead(hour.cpu, percent)}, memory ${orNotRead(hour.memory, percent)}, slow answers ${orNotRead(hour.slowPercent, percent)}, errors ${orNotRead(hour.errors, thousands)}.`;
}

function strainLine(strain, { hours, generatedAt }) {
  const goesOn = Date.parse(generatedAt) - Date.parse(strain.to) < GOES_ON_MS;
  const until = goesOn ? 'and it still goes on' : `until ${clock(strain.to)}, and it is over`;
  const from = `${date(strain.from)}, ${clock(strain.from)} (Paris)`;
  return `The server was strained from ${from} ${until}: ${why(strain.reasons)}. ${figuresOf(strain, hours)}`;
}

/**
 * The problems of the email: a strain of the last 26 hours that he was not told of. `woken`: this run was
 * started by the 5-minute check for a strain, so it says the last one, and says so too when it cannot.
 */
export function trafficProblems(part, { woken = false } = {}) {
  if (part.read !== 'ok')
    return woken ? ['The server was strained, and this run could not read how.'] : [];
  const news = Date.parse(part.generatedAt) - NEWS_HOURS * HOUR;
  const recent = part.strains.filter((strain) => Date.parse(strain.to) > news);
  if (woken && recent.length === 0)
    return ['The server was strained a few minutes ago, and this run found no trace of it.'];
  return recent
    .filter((strain, i) => !strain.told || (woken && i === recent.length - 1))
    .map((strain) => strainLine(strain, part));
}
