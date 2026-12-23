/**
 * The server under the containers (ops dashboard spec, slice 9, rulings 1621-1632): the dashboard's
 * Server page and the "Server" section of the ops email. Every sentence is written here, once;
 * `server-lines.mjs` prints the email's lines, and says when a sign-in is a problem.
 *
 * The door's `server` answer says part by part what was read. A part that was not is named, and never
 * reads as "nothing to do" or "nobody signed in".
 */

const FAILED = Object.freeze({ read: 'failed' });
const DAY_MS = 24 * 60 * 60 * 1000;
/** A restart or an update waits too long after this many full days (ruling 1623). */
export const LATE_AFTER_DAYS = 7;
/** Debian's lists and its installer each run once a day: three days without one is a fault. */
const STALE_AFTER_DAYS = 3;
/** A sign-in is news for this long: the daily run may start late (ruling 1632, my call 1). */
export const STRANGER_HOURS = 26;
/** The share of the memory left below which the server may stop a program to go on. */
const LOW_MEMORY = 0.1;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function msSince(since, at) {
  const ms = at - (typeof since === 'string' ? Date.parse(since) : Number.NaN);
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}
const daysSince = (since, at) => {
  const ms = msSince(since, at);
  return ms === null ? null : Math.floor(ms / DAY_MS);
};
/** The longest wait of these, in full days; null when no date was read. */
const longest = (rows, at) => {
  const days = rows.map((row) => daysSince(row.since, at)).filter((n) => n !== null);
  return days.length ? Math.max(...days) : null;
};
const waited = (days) => days !== null && days >= LATE_AFTER_DAYS;

/** One line of "to do": what, since when, whether it is orange, and what it means. */
const item = (id, what, days, late, means) => ({ id, what, days, late, means });

/**
 * Whether a security update should be there no more: the server installs them by itself once a day
 * (ruling 1630). Overdue when it was already seen before the installer's last run, or for a full day.
 */
function overdue({ since }, installerRanAt, at) {
  const seen = Date.parse(since ?? '');
  const ran = Date.parse(installerRanAt ?? '');
  return seen < ran || (daysSince(since, at) ?? 0) >= 1;
}

function updateItems({ packages, refreshedAt, installerRanAt }, at) {
  const of = (kind) => packages.filter((one) => one.kind === kind);
  const security = of('security').filter((one) => overdue(one, installerRanAt, at));
  const [docker, other] = [of('docker'), of('other')];
  const stale = [refreshedAt, installerRanAt].some((ran) => {
    const days = daysSince(ran, at);
    return days === null || days >= STALE_AFTER_DAYS;
  });
  return [
    security.length &&
      item(
        'security',
        `Install ${many(security.length, 'security update')}`,
        longest(security, at),
        true,
        'The server installs these by itself, and did not.',
      ),
    stale &&
      item(
        'installer',
        'Check the automatic updates',
        null,
        true,
        'They did not run for 3 days or more: the server may not know of new updates.',
      ),
    docker.length &&
      item(
        'docker',
        'Update Docker',
        longest(docker, at),
        waited(longest(docker, at)),
        'It restarts every part of MyClash: choose a quiet moment.',
      ),
    other.length &&
      item(
        'other',
        `Install ${many(other.length, 'other update')}`,
        longest(other, at),
        waited(longest(other, at)),
        'The server installs most of these by itself: one that stays is held back or failed.',
      ),
  ].filter(Boolean);
}

function machineItems(machine, diskStatus) {
  const { memoryTotalBytes: total, memoryAvailableBytes: left } = machine;
  const lowMemory = total > 0 && left !== null && left / total < LOW_MEMORY;
  return [
    ['warning', 'critical'].includes(diskStatus) &&
      item('disk', 'Free disk space', null, true, 'A full disk stops the scoring.'),
    lowMemory &&
      item(
        'memory',
        'Free memory',
        null,
        true,
        'Less than 10 % is left: a program may be stopped.',
      ),
  ].filter(Boolean);
}

function listItems({ listSet, listUnreadable }) {
  if (!listSet)
    return [
      item(
        'list',
        'Set the list of known sign-ins',
        null,
        true,
        'Without it nobody who signs in to the server is checked.',
      ),
    ];
  if (!listUnreadable) return [];
  const words = `${many(listUnreadable, 'line')} of it cannot be read`;
  return [item('list', 'Correct the list of known sign-ins', null, true, `${words}.`)];
}

function restartItems({ read, needed, since }, at) {
  if (read !== 'ok' || !needed) return [];
  const days = daysSince(since, at);
  const means =
    'An installed update starts to work after a restart. MyClash stops for a few minutes.';
  return [item('restart', 'Restart the server', days, waited(days), means)];
}

const stateOf = (answer) =>
  isObject(answer.state) && answer.state.read === 'ok'
    ? answer.state
    : { machine: null, restart: FAILED, updates: FAILED };

/** `known === false` within the last 26 hours; a sign-in with no date is news. */
const isNews = (row, at) => {
  const ms = msSince(row.last, at);
  return row.known === false && (ms === null || ms < STRANGER_HOURS * 3_600_000);
};

/**
 * The snapshot's `server`: `{ read: 'failed' }`, or what the page shows. `diskStatus` is the word of
 * the round's own disk reading: the limits are the console's.
 */
export function serverPart(answer, diskStatus) {
  const at = Date.parse(isObject(answer) ? answer.generatedAt : '');
  if (!Number.isFinite(at)) return FAILED;
  const { machine, restart, updates } = stateOf(answer);
  const logins = isObject(answer.logins) && answer.logins.read === 'ok' ? answer.logins : null;
  if (!machine && !logins) return FAILED;

  const todo = [
    ...restartItems(restart, at),
    ...(updates.read === 'ok' ? updateItems(updates, at) : []),
    ...(machine ? machineItems(machine, diskStatus) : []),
    ...(logins ? listItems(logins) : []),
  ];
  const pending =
    updates.read === 'ok'
      ? updates.packages.filter(
          (one) => one.kind === 'security' && !overdue(one, updates.installerRanAt, at),
        ).length
      : 0;
  const rows = (logins?.rows ?? []).map((row) => ({ ...row, news: isNews(row, at) }));
  return {
    read: 'ok',
    generatedAt: answer.generatedAt,
    todo,
    late: todo.some((one) => one.late),
    pending,
    notRead: [
      ...(machine ? [] : ['the machine']),
      ...(restart.read === 'ok' ? [] : ['the restart']),
      ...(updates.read === 'ok' ? [] : ['the updates']),
      ...(logins ? [] : ['the sign-ins']),
    ],
    machine,
    logins: logins
      ? { since: logins.since, failures: logins.failures, bans: logins.bans, rows }
      : null,
    strangers: rows.filter((row) => row.news),
  };
}

const sentence = (text) => text[0].toUpperCase() + text.slice(1);

/** The page's first line. A sign-in that is not on the list comes before anything to do. */
export function serverHeadline(part) {
  if (part.read !== 'ok') return 'Not read';
  const accounts = part.strangers.length;
  if (accounts === 1) return 'A sign-in to the server is not on your list';
  if (accounts > 1) return `Sign-ins to the server that are not on your list: ${accounts}`;
  if (part.todo.length > 0) return `${many(part.todo.length, 'thing')} to do on the server`;
  return part.notRead.length > 0 ? 'Nothing to do in what was read' : 'Nothing to do on the server';
}

const PARIS = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Paris',
});
/** "mallory, by password, 23 Dec, 04:12 (Paris), from 203.0.x.x". */
function signInWords({ account, how, last, from }) {
  const at = Date.parse(last ?? '');
  const by = how === 'key' ? 'by a key that is not on it' : `by ${how}`;
  const when = Number.isFinite(at) ? `${PARIS.format(at)} (Paris)` : 'at an unknown time';
  return `${account ?? 'an account with an unreadable name'}, ${by}, ${when}, from ${from ?? 'an unknown address'}`;
}

const waitWords = ({ days, means }) => {
  if (days === null) return means;
  return days === 0 ? 'waiting for less than a day.' : `waiting for ${many(days, 'day')}.`;
};

/**
 * The email's lines: `problems` go in its Problems section and send the push, `lines` in its Server
 * section. `woken`: this run was started by the 5-minute check for a sign-in, so it says it, and
 * says so too when it cannot read who it was. Told already is a line, not a second push (1632).
 */
export function serverLines(part, { woken = false } = {}) {
  const unread = 'Somebody signed in to the server in a way that is not on your list, and this run';
  const blind = part.read !== 'ok' || part.logins === null;
  const problems = blind
    ? woken
      ? [`${unread} could not read who.`]
      : []
    : part.strangers
        .filter((row) => woken || !row.told)
        .map((row) => `A sign-in to the server is not on your list: ${signInWords(row)}.`);
  if (part.read !== 'ok') return { problems, lines: ['Not read.'] };
  const told = part.strangers.filter((row) => !woken && row.told);
  const lines = [
    ...told.map((row) => `Told already, not on your list: ${signInWords(row)}.`),
    ...part.todo.map((one) => `${one.what}: ${waitWords(one)}`),
  ];
  if (part.todo.length === 0)
    lines.push(part.notRead.length > 0 ? 'Nothing to do in what was read.' : 'Nothing to do.');
  if (part.pending > 0)
    lines.push(
      `${sentence(many(part.pending, 'security update'))} will be installed by the server.`,
    );
  if (part.notRead.length > 0) lines.push(`Not read: ${part.notRead.join(', ')}.`);
  return { problems, lines };
}

const WAIT = /: waiting for (\d+) days?\.$/u;
/** What is orange whatever its age: a fault, or something the operator alone can set. */
const AT_ONCE =
  /^(Install \d+ security updates?|Check the automatic|Free |Set the list|Correct the list)/u;

/** The sender's colour for a line of the Server section: `bad`, `warn`, or null. */
export function serverLineTone(line) {
  if (line.startsWith('Told already, not on your list: ')) return 'bad';
  // Nobody is checked while the sign-ins are not read, as with no list.
  if (line === 'Not read.' || /^Not read: .*the sign-ins/u.test(line)) return 'warn';
  const late = Number(WAIT.exec(line)?.[1] ?? 0) >= LATE_AFTER_DAYS;
  return late || AT_ONCE.test(line) ? 'warn' : null;
}
