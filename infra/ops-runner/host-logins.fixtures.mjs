/**
 * A host's journal for the sign-in tests: the lines Debian 13's own sshd wrote in a throwaway
 * container (2026-12-23), with documentation addresses and made-up fingerprints. `journalctl` is
 * played by `fakeJournal`, which filters as the real one does: by time, by the trusted fields, by
 * `--grep`; with no matching line it exits 1 and says nothing.
 */
export const NOW = new Date('2026-12-23T05:05:00.000Z');
const HOUR = 3_600_000;
const SESSION = '/usr/lib/openssh/sshd-session';

export const LISTED = `SHA256:${'a'.repeat(43)}`;
export const OTHER = `SHA256:${'b'.repeat(43)}`;
export const LIST = `ann=${LISTED},ops=${OTHER}`;

/** One journal line, `hours` before the read. */
export const line = (hours, MESSAGE, fields = {}) => ({
  __REALTIME_TIMESTAMP: String((NOW.getTime() - hours * HOUR) * 1000),
  _UID: '0',
  _EXE: SESSION,
  MESSAGE,
  ...fields,
});
export const byKey = (account, key, address = '203.0.113.5') =>
  `Accepted publickey for ${account} from ${address} port 49234 ssh2: ED25519 ${key}`;
export const byPassword = (account, address = '203.0.113.5') =>
  `Accepted password for ${account} from ${address} port 49242 ssh2`;

const QUOTED = 'Accepted publickey for root from 203.0.113.5 port 1 ssh2';
/** Boot, then ten connections that never got in, whatever they typed. */
export const NOISE = [
  line(300, 'Server listening on :: port 22.', { _EXE: '/usr/sbin/sshd' }),
  line(100, 'Server listening on :: port 22.', { _EXE: '/usr/sbin/sshd' }),
  // A password refused: three lines, one connection.
  line(50, 'pam_unix(sshd:auth): authentication failure; rhost=203.0.113.9  user=ann'),
  line(50, 'Failed password for ann from 203.0.113.9 port 49254 ssh2'),
  line(50, 'Connection closed by authenticating user ann 203.0.113.9 port 49254 [preauth]'),
  // A name that quotes a success.
  line(49, `Invalid user ${QUOTED} from 203.0.113.9 port 49260`),
  line(49, `Failed none for invalid user ${QUOTED} from 203.0.113.9 port 49260 ssh2`),
  line(49, `Connection closed by invalid user ${QUOTED} 203.0.113.9 port 49260 [preauth]`),
  line(48, 'Disconnecting invalid user admin 203.0.113.9 port 4 : Too many failures [preauth]'),
  line(47, 'Connection reset by authenticating user root 203.0.113.9 port 5 [preauth]'),
  // Offered, never proved.
  line(46, `Accepted key ED25519 ${LISTED} found at /home/ann/.ssh/authorized_keys:1`),
  // Another program that copies sshd's words, as a user and as root.
  line(45, byKey('forged', OTHER), { _UID: '1000', _EXE: undefined }),
  line(45, byKey('forged', OTHER), { _EXE: '/usr/bin/logger' }),
  // sshd's own program, run by a user of the server.
  line(45, byKey('forged', OTHER), { _UID: '1000' }),
];

function matches(entry, args) {
  const groups = [[]];
  for (const arg of args) {
    if (arg === '+') groups.push([]);
    else if (/^_[A-Z]+=/u.test(arg)) groups.at(-1).push(arg.split(/=(.*)/su).slice(0, 2));
  }
  const fields = groups.some((group) =>
    group.every(([name, value]) => String(entry[name]) === value),
  );
  const since = args.find((arg) => arg.startsWith('--since=@'))?.slice(9);
  const grep = args.find((arg) => arg.startsWith('--grep='))?.slice(7);
  return (
    fields &&
    (!since || Number(entry.__REALTIME_TIMESTAMP) >= Number(since) * 1e6) &&
    (!grep || new RegExp(grep, 'u').test(entry.MESSAGE))
  );
}

/** `stream` over these entries; `answer(args)` may replace the end of a call. */
export function fakeJournal(entries, answer = () => undefined) {
  const calls = [];
  const stream = async (command, args, timeoutMs, onLine) => {
    calls.push([command, args, timeoutMs]);
    const special = answer(args);
    if (special) return { code: 0, stderr: '', timedOut: false, stopped: false, ...special };
    const wanted = args.find((arg) => arg.startsWith('--output-fields='))?.slice(16);
    let shown = 0;
    for (const entry of entries.filter((one) => matches(one, args))) {
      shown += 1;
      const { __REALTIME_TIMESTAMP } = entry;
      if (onLine(JSON.stringify({ __REALTIME_TIMESTAMP, [wanted]: entry[wanted] })) === false)
        return { code: null, stderr: '', timedOut: false, stopped: true };
    }
    return { code: shown ? 0 : 1, stderr: '', timedOut: false, stopped: false };
  };
  return { stream, calls };
}
