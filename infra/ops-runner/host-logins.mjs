/**
 * Who signed in to the server over SSH (ops dashboard spec, slice 9, rulings 1624, 1626, 1631), from
 * the host's journal, read-only.
 *
 * A log line is a stranger's text in part: the name typed at a sign-in can read "Accepted publickey
 * for root", and any program can write a line that looks like sshd's. So a line counts only when
 * journald itself says that sshd's own program wrote it as root (`_EXE`, `_UID`: no writer can set
 * them), and only in its whole shape, from its first word.
 *
 * What leaves here: an account that got in, how, when, and half its address. Never a whole address,
 * never a name from a failed attempt, never a line. Nothing of it is logged: the ops agent's door
 * can read this container's log.
 */
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { HOST_ROOT } from './host-machine.mjs';

/** Each read of the journal; the API waits 15 s for the whole answer. */
export const JOURNAL_TIMEOUT_MS = 8_000;
const HOUR_MS = 3_600_000;
export const LOGIN_DAYS = 7;
/** More than a day: the daily run may start late, and must not miss a sign-in between two runs. */
export const STRANGER_HOURS = 26;
const MAX_ROWS = 50;

const SSHD = ['/usr/lib/openssh/sshd-session', '/usr/sbin/sshd'];
const BY_SSHD = SSHD.flatMap((exe, i) => [...(i ? ['+'] : []), '_UID=0', `_EXE=${exe}`]);
const ACCEPTED =
  /^Accepted ([a-z][a-z/-]{0,40}) for (.+) from (\S+) port \d{1,5}(?: ssh2)?(?:: (.+))?$/u;
/** One connection that never got in ends with exactly one of these. */
export const FAILED =
  '^(Connection (closed|reset) by|Disconnected from|Disconnecting) (authenticating|invalid) user ';
const ACCOUNT = /^[a-z_][a-z0-9_.-]{0,31}\$?$/iu;
const FINGERPRINT = /SHA256:[A-Za-z0-9+/]{43}/u;

/** `ann=SHA256:…,bob=SHA256:…` → the pairs, how many entries could not be read, and whether
 * there is a list at all. A list of typing mistakes is a list: with it every sign-in is checked. */
export function parseKnownLogins(text) {
  const entries = String(text ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const pairs = entries.filter((entry) => {
    const at = entry.indexOf('=');
    const key = entry.slice(at + 1);
    return at > 0 && ACCOUNT.test(entry.slice(0, at)) && FINGERPRINT.exec(key)?.[0] === key;
  });
  return {
    set: entries.length > 0,
    pairs: new Set(pairs),
    unreadable: entries.length - pairs.length,
  };
}

/** `203.0.113.5` → `203.0.x.x`, `2001:db8::1` → `2001:db8:x`; anything else → null. */
export function halfAddress(address) {
  const text = String(address).replace(/^::ffff:(?=\d+\.)/iu, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/u.exec(text);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  if (!/^[0-9a-f:]+(%\w+)?$/iu.test(text) || !text.includes(':')) return null;
  const [first, second] = text.split(':');
  return `${first || '0'}:${second || '0'}:x`;
}

/** A line of `journalctl -o json` as a sign-in, or null. `account: null` = a name of an odd shape. */
export function parseAccepted(line) {
  const entry = JSON.parse(line);
  // journald gives a message with an unprintable byte as a list of bytes.
  const text = Array.isArray(entry.MESSAGE)
    ? Buffer.from(entry.MESSAGE).toString('utf8')
    : entry.MESSAGE;
  const match = typeof text === 'string' ? ACCEPTED.exec(text) : null;
  if (!match) return null;
  const [, method, account, address, detail] = match;
  return {
    account: ACCOUNT.test(account) ? account : null,
    method,
    fingerprint: FINGERPRINT.exec(detail ?? '')?.[0] ?? null,
    from: halfAddress(address),
    at: new Date(Number(entry.__REALTIME_TIMESTAMP) / 1000).toISOString(),
  };
}

/** Whether a sign-in is on the operator's list; null when there is no list (ruling 1631). */
function isKnown({ account, method, fingerprint }, { set, pairs }) {
  if (!set) return null;
  return method === 'publickey' && pairs.has(`${account}=${fingerprint}`);
}

function journal(root, since, extra) {
  return [
    `--directory=${path.posix.join(root, 'var/log/journal')}`,
    ...['--quiet', '--no-pager', '-o', 'json'],
    ...(since ? [`--since=@${Math.floor(since / 1000)}`] : []),
    ...extra,
  ];
}

/**
 * Runs `journalctl` and hands each line to `onLine`. With no matching line it exits 1 and says
 * nothing on stderr; any word there, or the time running out, is a failed read.
 */
async function journalLines(stream, args, onLine) {
  const { code, stderr, timedOut, stopped } = await stream(
    'journalctl',
    args,
    JOURNAL_TIMEOUT_MS,
    onLine,
  );
  if (stopped) return;
  if (timedOut || stderr || (code !== 0 && code !== 1)) throw new Error('the journal was not read');
}

async function signIns(stream, root, since) {
  const found = [];
  const args = ['--output-fields=MESSAGE', '--grep=^Accepted ', ...BY_SSHD];
  await journalLines(stream, journal(root, since, args), (line) => {
    const signIn = parseAccepted(line);
    if (signIn) found.push(signIn);
  });
  return found;
}

/** The oldest line that matches, or null when there is none. */
async function firstLine(stream, args) {
  let first = null;
  await journalLines(stream, args, (line) => {
    first = JSON.parse(line);
    return false;
  });
  return first;
}

/**
 * When the journal starts (ms), or null when it cannot say who signed in: an empty folder, or no
 * line of sshd in a week. "Nobody signed in" would then be a guess.
 */
async function journalStart(stream, root, now) {
  const week = now.getTime() - LOGIN_DAYS * 24 * HOUR_MS;
  const [oldest, sshd] = await Promise.all([
    firstLine(stream, journal(root, null, ['--output-fields=_PID'])),
    firstLine(stream, journal(root, week, ['--output-fields=_PID', ...BY_SSHD])),
  ]);
  return oldest && sshd ? Number(oldest.__REALTIME_TIMESTAMP) / 1000 : null;
}

async function countFailures(stream, root, since) {
  let count = 0;
  // No message is asked for: the name a stranger typed never enters this process.
  const args = ['--output-fields=_PID', `--grep=${FAILED}`, ...BY_SSHD];
  await journalLines(stream, journal(root, since, args), () => {
    count += 1;
  });
  return count;
}

/** Addresses fail2ban banned at sshd's door in the last 24 hours: it keeps no more (null: not read). */
export function countBans(file, nowMs) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const since = Math.floor((nowMs - 24 * HOUR_MS) / 1000);
    const row = db
      .prepare('select count(distinct ip) as n from bans where jail = ? and timeofban > ?')
      .get('sshd', since);
    return Number(row.n);
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

/** One row per account and way in, the ones that are not on the list first. */
function rowsOf(found, list) {
  const rows = new Map();
  for (const signIn of found) {
    const known = isKnown(signIn, list);
    const how = signIn.method === 'publickey' ? (known ? 'listed key' : 'key') : signIn.method;
    const key = `${signIn.account} ${how}`;
    const row = rows.get(key) ?? { account: signIn.account, how, known, count: 0, last: '' };
    row.count += 1;
    if (signIn.at >= row.last) Object.assign(row, { last: signIn.at, from: signIn.from });
    rows.set(key, row);
  }
  return [...rows.values()]
    .sort(
      (a, b) => Number(a.known !== false) - Number(b.known !== false) || (a.last < b.last ? 1 : -1),
    )
    .slice(0, MAX_ROWS);
}

/** The last 7 days, for the ops dashboard. */
export async function readLogins({ stream, root = HOST_ROOT, now = new Date(), knownLogins }) {
  const list = parseKnownLogins(knownLogins);
  const since = now.getTime() - LOGIN_DAYS * 24 * HOUR_MS;
  const about = { listSet: list.set, listUnreadable: list.unreadable };
  try {
    const [start, found, failures] = await Promise.all([
      journalStart(stream, root, now),
      signIns(stream, root, since),
      countFailures(stream, root, since),
    ]);
    if (start === null) return { read: 'failed', ...about };
    return {
      read: 'ok',
      ...about,
      since: new Date(Math.max(start, since)).toISOString(),
      rows: rowsOf(found, list),
      failures,
      bans: countBans(path.posix.join(root, 'var/lib/fail2ban/fail2ban.sqlite3'), now.getTime()),
    };
  } catch {
    return { read: 'failed', ...about };
  }
}

/**
 * The sign-ins of the last 26 hours that are not on the list, for the 5-minute check: each account
 * once, with its latest time. Only the successes are read, so a night of attempts costs nothing.
 */
export async function readRecentStrangers({
  stream,
  root = HOST_ROOT,
  now = new Date(),
  knownLogins,
}) {
  const list = parseKnownLogins(knownLogins);
  if (!list.set) return { read: 'ok', listSet: false, strangers: [] };
  try {
    const [start, found] = await Promise.all([
      journalStart(stream, root, now),
      signIns(stream, root, now.getTime() - STRANGER_HOURS * HOUR_MS),
    ]);
    if (start === null) return { read: 'failed', listSet: true, strangers: [] };
    const last = new Map();
    for (const signIn of found) {
      if (isKnown(signIn, list) !== false) continue;
      if (signIn.at > (last.get(signIn.account) ?? '')) last.set(signIn.account, signIn.at);
    }
    const strangers = [...last].map(([account, at]) => ({ account, at })).slice(0, MAX_ROWS);
    return { read: 'ok', listSet: true, strangers };
  } catch {
    return { read: 'failed', listSet: true, strangers: [] };
  }
}
