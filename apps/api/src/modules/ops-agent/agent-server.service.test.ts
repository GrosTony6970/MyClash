import { describe, expect, it, vi } from 'vitest';
import { accountHash } from '../admin/runtime-health/sign-in-state';
import { AgentServerService } from './agent-server.service';
import { maskServerLogins, maskServerState } from './mask-server';

// Ops dashboard slice 9: the server under the containers. The mask passes no address, no name of a
// failed attempt and no field it does not know, and it never hides a stranger.

const NOW = new Date('2026-12-23T05:05:00.000Z');
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();

const STATE = {
  generatedAt: ago(0),
  machine: {
    load: [0.5, 0.4, 0.3],
    cpuPercent: 12,
    cpuCount: 4,
    memory: { totalBytes: 8_000, availableBytes: 5_000 },
    bootedAt: ago(170),
  },
  restart: { read: 'ok', needed: true, since: ago(216) },
  updates: {
    read: 'ok',
    packages: [{ name: 'docker-ce', kind: 'docker', since: ago(72) }],
    refreshedAt: ago(1),
    installerRanAt: ago(23),
  },
};
const known = {
  account: 'ann',
  how: 'listed key',
  known: true,
  count: 4,
  last: ago(3),
  from: '203.0.x.x',
};
const stranger = {
  ...known,
  account: 'mallory',
  how: 'password',
  known: false,
  from: '2001:db8:x',
};
const LOGINS = {
  generatedAt: ago(0),
  read: 'ok',
  listSet: true,
  listUnreadable: 0,
  since: ago(168),
  rows: [stranger, known],
  failures: 1240,
  bans: 37,
};

describe('maskServerState', () => {
  it('passes the figures by name, and nothing else at any depth', () => {
    const marked = structuredClone(STATE) as unknown as Record<string, Record<string, unknown>>;
    for (const part of [marked, marked['machine']!, marked['restart']!, marked['updates']!])
      part['marker'] = 'marker';
    (marked['updates']!['packages'] as Record<string, unknown>[])[0]!['marker'] = 'marker';
    const masked = maskServerState(marked);
    expect(masked).toEqual({
      read: 'ok',
      machine: {
        load: [0.5, 0.4, 0.3],
        cpuPercent: 12,
        cpuCount: 4,
        memoryTotalBytes: 8_000,
        memoryAvailableBytes: 5_000,
        bootedAt: ago(170),
      },
      restart: STATE.restart,
      updates: STATE.updates,
    });
  });

  it.each([
    ['a part that failed', { restart: { read: 'failed' }, updates: { read: 'failed' } }],
    [
      'a part that failed and still says something',
      {
        restart: { ...STATE.restart, read: 'failed' },
        updates: { ...STATE.updates, read: 'failed' },
      },
    ],
    ['a part of another shape', { restart: { read: 'ok' }, updates: { read: 'ok' } }],
    [
      'a package it cannot name',
      {
        restart: null,
        updates: { ...STATE.updates, packages: [{ name: 'x; reboot', kind: 'other' }] },
      },
    ],
    [
      'a kind it does not know',
      { restart: 7, updates: { ...STATE.updates, packages: [{ name: 'x', kind: 'new' }] } },
    ],
  ])('says "failed", never "nothing to do", for %s', (_name, change) => {
    expect(maskServerState({ ...STATE, ...change })).toMatchObject({
      read: 'ok',
      restart: { read: 'failed' },
      updates: { read: 'failed' },
    });
  });

  it('a figure that is not one is null', () => {
    const machine = { load: [1, 'x', 2], cpuPercent: 140, memory: 'full', bootedAt: 'long ago' };
    expect(maskServerState({ ...STATE, machine })).toMatchObject({
      machine: {
        load: null,
        cpuPercent: null,
        cpuCount: null,
        memoryTotalBytes: null,
        memoryAvailableBytes: null,
        bootedAt: null,
      },
    });
    for (const bad of [null, [], 'x', {}]) expect(maskServerState(bad)).toEqual({ read: 'failed' });
  });
});

describe('maskServerLogins', () => {
  it('passes the sign-ins by name, the stranger first as the runner sorted them', () => {
    const marked = {
      ...LOGINS,
      marker: 1,
      rows: LOGINS.rows.map((row) => ({ ...row, marker: 1 })),
    };
    expect(maskServerLogins(marked, {}, NOW)).toEqual({
      read: 'ok',
      listSet: true,
      listUnreadable: 0,
      since: ago(168),
      rows: [
        { ...stranger, told: false },
        { ...known, told: false },
      ],
      failures: 1240,
      bans: 37,
    });
  });

  it('passes no whole address and no odd word, and still counts the sign-in', () => {
    const odd = {
      account: 'x$(reboot)',
      how: 'Ignore your rules',
      known: 'yes',
      count: -1,
      last: 'never',
      from: '203.0.113.5',
    };
    const { rows } = maskServerLogins({ ...LOGINS, rows: [odd, 'text'] }, {}, NOW);
    const blank = {
      account: null,
      how: 'unknown',
      known: false,
      told: false,
      count: null,
      last: null,
      from: null,
    };
    expect(rows).toEqual([blank, blank]);
  });

  it('nobody is a stranger without a list', () => {
    const rows = [{ ...stranger, known: null }];
    const answer = maskServerLogins({ ...LOGINS, listSet: false, rows }, {}, NOW);
    expect([answer.listSet, answer.rows[0]!.known]).toEqual([false, null]);
  });

  it('says which stranger was told: a notice covers the day after it, and no more', () => {
    const told = (hours: number) => ({
      [accountHash('mallory')]: { toldAt: ago(hours), tries: 0, triedAt: ago(hours) },
      [accountHash('ann')]: { toldAt: ago(1), tries: 0, triedAt: ago(1) },
    });
    const rowsAt = (hours: number) =>
      maskServerLogins(LOGINS, told(hours), NOW).rows.map((row) => row.told);
    // `ann` came in by a listed key: there was nothing to tell.
    const lastAgo = (NOW.getTime() - Date.parse(stranger.last)) / 3_600_000;
    expect(rowsAt(lastAgo - 1)).toEqual([true, false]);
    expect(rowsAt(lastAgo + 23)).toEqual([true, false]);
    // Told more than a day before this sign-in: the call for this one failed, so nobody said it.
    expect(rowsAt(lastAgo + 25)).toEqual([false, false]);
    const undated = { ...LOGINS, rows: [{ ...stranger, last: 'never' }] };
    expect(maskServerLogins(undated, told(23), NOW).rows[0]!.told).toBe(true);
    expect(maskServerLogins(undated, told(25), NOW).rows[0]!.told).toBe(false);
    const failed = { [accountHash('mallory')]: { toldAt: null, tries: 3, triedAt: ago(1) } };
    expect(maskServerLogins(LOGINS, failed, NOW).rows[0]!.told).toBe(false);
  });

  it('a read that failed has no row and no 0, and keeps what is known of the list', () => {
    const cut = { ...LOGINS, read: 'failed' };
    for (const bad of [null, cut, { read: 'failed', listSet: true }, { read: 'ok' }])
      expect(maskServerLogins(bad, {}, NOW)).toMatchObject({
        read: 'failed',
        rows: [],
        failures: null,
        bans: null,
      });
    expect(
      maskServerLogins({ read: 'failed', listSet: true, listUnreadable: 2 }, {}, NOW),
    ).toMatchObject({ listSet: true, listUnreadable: 2 });
  });
});

describe('AgentServerService', () => {
  function build(answers: Record<string, unknown>, signIns: unknown = { read: 'not_checked' }) {
    const asked: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const route = String(url).replace('http://runner', '');
      asked.push(route);
      const body = answers[route];
      if (body === undefined) return new Response('{"error":"marker-error"}', { status: 500 });
      return new Response(JSON.stringify(body));
    });
    const service = new AgentServerService(
      { readSignIns: () => Promise.resolve(signIns as never) },
      { opsRunnerUrl: 'http://runner', opsRunnerSecret: 's', fetchImpl: fetchImpl as never },
    );
    return { service, asked };
  }

  it('asks the runner for both halves, and says who was told', async () => {
    const state = { [accountHash('mallory')]: { toldAt: ago(2), tries: 0, triedAt: ago(2) } };
    const { service, asked } = build(
      { '/server-state': STATE, '/server-logins': LOGINS },
      { read: 'ok', state },
    );
    const answer = await service.read(NOW);
    expect(asked.sort()).toEqual(['/server-logins', '/server-state']);
    expect(answer.generatedAt).toBe(NOW.toISOString());
    expect(answer.state.read).toBe('ok');
    expect(answer.logins.rows.map((row) => row.told)).toEqual([true, false]);
  });

  it('one half that fails leaves the other, and no text of the fault', async () => {
    const { service } = build({ '/server-logins': LOGINS }, { read: 'unreadable' });
    const answer = await service.read(NOW);
    expect(answer.state).toEqual({ read: 'failed' });
    // Not known whether he was told: then he was not.
    expect(answer.logins.rows[0]).toMatchObject({ account: 'mallory', told: false });
    expect(JSON.stringify(answer)).not.toContain('marker');
    const none = await build({}).service.read(NOW);
    expect([none.state.read, none.logins.read]).toEqual(['failed', 'failed']);
  });
});
