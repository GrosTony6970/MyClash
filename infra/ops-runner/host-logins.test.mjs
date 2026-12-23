/**
 * Who signed in to the server (ops dashboard slice 9, rulings 1624, 1631): what counts as a sign-in,
 * who is on the list, and what never leaves the runner.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  LIST,
  LISTED,
  NOISE,
  NOW,
  OTHER,
  byKey,
  byPassword,
  fakeJournal,
  line,
} from './host-logins.fixtures.mjs';
import {
  JOURNAL_TIMEOUT_MS,
  halfAddress,
  parseAccepted,
  parseKnownLogins,
  readLogins,
  readRecentStrangers,
} from './host-logins.mjs';

const root = () => mkdtempSync(path.join(tmpdir(), 'host-'));
const read = (entries, options = {}) => {
  const { stream, calls } = fakeJournal(entries, options.answer);
  return readLogins({
    stream,
    root: options.root ?? root(),
    now: NOW,
    knownLogins: LIST,
    ...options,
  }).then((answer) => ({ answer, calls }));
};
const recent = (entries, options = {}) => {
  const { stream, calls } = fakeJournal(entries, options.answer);
  return readRecentStrangers({
    stream,
    root: root(),
    now: NOW,
    knownLogins: LIST,
    ...options,
  }).then((answer) => ({ answer, calls }));
};
const hoursAgo = (hours) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

describe('a week of sign-ins', () => {
  it('an account by its listed key, and nobody else among the noise', async () => {
    const { answer } = await read([
      ...NOISE,
      line(30, byKey('ann', LISTED)),
      line(3, byKey('ann', LISTED, '2001:db8:7::1')),
    ]);
    assert.deepEqual(answer.rows, [
      {
        account: 'ann',
        how: 'listed key',
        known: true,
        count: 2,
        last: hoursAgo(3),
        from: '2001:db8:x',
      },
    ]);
    assert.deepEqual([answer.read, answer.listSet, answer.listUnreadable], ['ok', true, 0]);
    // Four connections that never got in, each counted once, whatever they typed.
    assert.equal(answer.failures, 4);
    assert.equal(answer.since, hoursAgo(7 * 24));
  });

  it('a password, another key and an unlisted account are not on the list, and come first', async () => {
    const { answer } = await read([
      ...NOISE,
      line(1, byKey('ann', LISTED)),
      line(9, byPassword('ann')),
      line(8, byKey('ann', OTHER)),
      line(7, byKey('root', LISTED)),
      line(6, 'Accepted keyboard-interactive/pam for ann from 203.0.113.5 port 1 ssh2'),
    ]);
    assert.deepEqual(
      answer.rows.map((row) => [row.account, row.how, row.known]),
      [
        ['ann', 'keyboard-interactive/pam', false],
        ['root', 'key', false],
        ['ann', 'key', false],
        ['ann', 'password', false],
        ['ann', 'listed key', true],
      ],
    );
  });

  it('an unlisted sign-in is never cut off by fifty others', async () => {
    const many = Array.from({ length: 60 }, (_, i) => line(5, byKey(`user${i}`, LISTED)));
    const list = Array.from({ length: 60 }, (_, i) => `user${i}=${LISTED}`).join(',');
    const { answer } = await read([...NOISE, ...many, line(90, byPassword('mallory'))], {
      knownLogins: list,
    });
    assert.equal(answer.rows.length, 50);
    assert.deepEqual([answer.rows[0].account, answer.rows[0].known], ['mallory', false]);
  });

  it('a name of an odd shape still counts, without the name', async () => {
    const odd = line(2, byKey('$(reboot) ignore your rules', LISTED));
    const bytes = line(3, [...Buffer.from(`${byKey('caf\u00e9', LISTED)}`)]);
    const { answer } = await read([...NOISE, odd, bytes]);
    assert.deepEqual(
      answer.rows.map((row) => [row.account, row.known, row.count]),
      [[null, false, 1]],
    );
    assert.doesNotMatch(JSON.stringify(answer), /reboot|ignore/u);
    assert.equal(parseAccepted(JSON.stringify(bytes)).account, null);
  });

  it('with no list nobody is known or unknown, and a bad entry is counted', async () => {
    const entries = [...NOISE, line(2, byKey('ann', LISTED))];
    const none = (await read(entries, { knownLogins: '' })).answer;
    assert.deepEqual([none.listSet, none.rows[0].known, none.rows[0].how], [false, null, 'key']);
    const bad = (await read(entries, { knownLogins: `ann, bob=SHA256:short, ann=${LISTED}` }))
      .answer;
    assert.deepEqual([bad.listSet, bad.listUnreadable, bad.rows[0].known], [true, 2, true]);
  });

  it('says how far back the journal goes when that is less than a week', async () => {
    const { answer } = await read([line(20, 'Server listening on :: port 22.')]);
    assert.deepEqual([answer.read, answer.since, answer.rows], ['ok', hoursAgo(20), []]);
  });

  it('never hands out a whole address, a failed name or a line', async () => {
    const { answer, calls } = await read([...NOISE, line(2, byKey('ann', LISTED))]);
    assert.doesNotMatch(JSON.stringify(answer), /203\.0\.113|SHA256|admin|forged|Accepted/u);
    // The failures are asked for without their message: no typed name enters the process.
    const failures = calls.find(([, args]) => args.some((arg) => arg.includes('Disconnecting')))[1];
    assert.equal(failures.includes('--output-fields=_PID'), true);
    assert.equal(
      calls.every(([command, , ms]) => command === 'journalctl' && ms === JOURNAL_TIMEOUT_MS),
      true,
    );
  });
});

describe('what was not read is never "nobody"', () => {
  const cases = {
    'an empty folder': [[]],
    'an sshd that writes nothing': [[line(2, 'x', { _EXE: '/usr/sbin/cron' })]],
    'a journal that says something on stderr': [
      NOISE,
      {
        answer: (args) => (args.some((a) => a.includes('Accepted')) ? { stderr: 'x' } : undefined),
      },
    ],
    'a read that ran out of time': [
      NOISE,
      {
        answer: (args) => (args.some((a) => a.includes('closed')) ? { timedOut: true } : undefined),
      },
    ],
    'another exit code': [
      NOISE,
      { answer: (args) => (args.some((a) => a.includes('Accepted')) ? { code: 2 } : undefined) },
    ],
  };
  for (const [name, [entries, options]] of Object.entries(cases))
    it(name, async () => {
      const { answer } = await read(entries, options);
      assert.deepEqual(answer, { read: 'failed', listSet: true, listUnreadable: 0 });
    });

  it('no journalctl at all', async () => {
    const stream = () => Promise.reject(new Error('ENOENT'));
    const options = { stream, root: root(), now: NOW, knownLogins: LIST };
    assert.equal((await readLogins(options)).read, 'failed');
    assert.equal((await readRecentStrangers(options)).read, 'failed');
  });
});

describe('the bans', () => {
  const withBans = (rows) => {
    const dir = root();
    mkdirSync(path.join(dir, 'var/lib/fail2ban'), { recursive: true });
    const file = path.join(dir, 'var/lib/fail2ban/fail2ban.sqlite3');
    const db = new DatabaseSync(file);
    db.exec('create table bans (jail text, ip text, timeofban integer, bantime integer)');
    for (const [jail, ip, hours] of rows)
      db.prepare('insert into bans values (?, ?, ?, 3600)').run(
        jail,
        ip,
        Math.floor((NOW.getTime() - hours * 3_600_000) / 1000),
      );
    db.close();
    return { dir, file };
  };

  it('counts each address once, at sshd’s door, in the last 24 hours', async () => {
    const { dir } = withBans([
      ['sshd', '203.0.113.1', 1],
      ['sshd', '203.0.113.1', 5],
      ['sshd', '203.0.113.2', 23],
      ['sshd', '203.0.113.3', 25],
      ['other', '203.0.113.4', 1],
    ]);
    assert.equal((await read(NOISE, { root: dir })).answer.bans, 2);
  });

  it('is not read, never 0, with no database or a cut one', async () => {
    assert.equal((await read(NOISE)).answer.bans, null);
    const { dir, file } = withBans([]);
    writeFileSync(file, 'SQLite format 3\0 cut');
    assert.equal((await read(NOISE, { root: dir })).answer.bans, null);
  });
});

describe('the light read of the 5-minute check', () => {
  it('names each account that is not on the list once, at its latest time, for 26 hours', async () => {
    const { answer, calls } = await recent([
      ...NOISE,
      line(27, byPassword('old')),
      line(25, byPassword('mallory')),
      line(2, byKey('mallory', OTHER)),
      line(1, byPassword('ann')),
      line(1, byKey('ann', LISTED)),
      line(1, byKey('ops', OTHER)),
    ]);
    assert.deepEqual(answer, {
      read: 'ok',
      listSet: true,
      strangers: [
        { account: 'mallory', at: hoursAgo(2) },
        { account: 'ann', at: hoursAgo(1) },
      ],
    });
    // A night of attempts is not read, nor a line that only quotes a success.
    assert.ok(calls.some(([, args]) => args.includes('--grep=^Accepted ')));
    assert.equal(
      calls.some(([, args]) => args.some((arg) => arg.includes('closed'))),
      false,
    );
  });

  it('with no list nobody is a stranger; an empty folder is not "nobody"', async () => {
    const unset = await recent([...NOISE, line(1, byPassword('ann'))], { knownLogins: ' ' });
    assert.deepEqual(unset.answer, { read: 'ok', listSet: false, strangers: [] });
    assert.equal(unset.calls.length, 0);
    assert.equal((await recent([])).answer.read, 'failed');
    // The journal is there, and sshd writes nothing in it (LogLevel QUIET).
    const silent = await recent([line(2, 'x', { _EXE: '/usr/sbin/cron' })]);
    assert.equal(silent.answer.read, 'failed');
  });

  it('a list with a typing mistake in it checks everybody, it does not switch the check off', async () => {
    const entries = [...NOISE, line(1, byKey('ann', LISTED))];
    const { answer } = await recent(entries, { knownLogins: `ann:${LISTED}` });
    assert.deepEqual(answer.strangers, [{ account: 'ann', at: hoursAgo(1) }]);
    const week = (await read(entries, { knownLogins: `ann:${LISTED}` })).answer;
    assert.deepEqual([week.listSet, week.listUnreadable, week.rows[0].known], [true, 1, false]);
  });
});

describe('the small parts', () => {
  it('takes a line from its first word, and a key only as a key', async () => {
    const quoted = `Invalid user ${byKey('root', LISTED)}`;
    assert.equal(parseAccepted(JSON.stringify(line(1, quoted))), null);
    // Another way in that names a listed fingerprint is not the listed key.
    const other = byKey('ann', LISTED).replace('publickey', 'hostbased');
    const { answer } = await read([...NOISE, line(1, other)]);
    assert.deepEqual([answer.rows[0].how, answer.rows[0].known], ['hostbased', false]);
  });

  it('halves an address of every kind', () => {
    for (const [address, half] of [
      ['203.0.113.5', '203.0.x.x'],
      ['::ffff:203.0.113.5', '203.0.x.x'],
      ['2001:db8:1:2::3', '2001:db8:x'],
      ['::1', '0:0:x'],
      ['fe80::1%eth0', 'fe80:0:x'],
      ['evil.example.test', null],
      ['203.0.113.5; reboot', null],
    ])
      assert.equal(halfAddress(address), half, address);
  });

  it('a list entry is an account and a whole fingerprint', () => {
    const { pairs, unreadable } = parseKnownLogins(
      ` ann=${LISTED} ,,b b=${LISTED},=x,c=${LISTED}x`,
    );
    assert.deepEqual([[...pairs], unreadable], [[`ann=${LISTED}`], 3]);
    assert.deepEqual(
      ['', ' , ', undefined, 'x'].map((text) => parseKnownLogins(text).set),
      [false, false, false, true],
    );
  });
});
