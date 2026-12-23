/**
 * The Server page, its count in the menu, and what a stranger does to the Overview (ops dashboard
 * spec, slice 9, rulings 1621-1632), through the shared harness.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ALL_ON, NO_CVE, badge, calm, row } from './lib/ops-dashboard-overview-fixture.mjs';
import { CVE, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';
import { ANN, MALLORY, hoursAgo, quietAnswer, serverAnswer } from './lib/ops-server-fixture.mjs';

const page = (answer = serverAnswer(), hash = 'host', cve = CVE) => {
  const round = calm();
  round['server.json'] = answer;
  return open(hash, { snapshot: snapshotOf(round, ALL_ON), cve });
};
const said = (p, name) => text(p.$(`#host [data-draw="${name}"]`));
const table = (p, id) => p.$(`#${id}`);
const rows = (p, id) => [...table(p, id).tBodies[0].rows].map((tr) => [...tr.cells].map(text));
const pills = (p, id) =>
  [...table(p, id).querySelectorAll('.mc-pill')].map((el) => [text(el), el.className]);
const cells = (p) =>
  [...p.document.querySelectorAll('#mc-server-cells .mc-cell')].map((c) => [
    text(c.querySelector('.mc-big')),
    text(c.querySelector('.mc-cell-text')),
  ]);
const menu = (p) => {
  const el = p.$('#mc-nav a[href="#host"] .mc-badge');
  return [text(el), el.classList.contains('mc-act')];
};
const shown = (p) =>
  [...p.document.querySelectorAll('#host [data-server-when]')]
    .filter((el) => !el.hidden)
    .map((el) => el.dataset.serverWhen);

describe('the Server page', () => {
  it('the mockup’s morning: what to do first, orange from 7 days', () => {
    const p = page();
    assert.equal(said(p, 'server-lead'), '2 things to do on the server.');
    assert.deepEqual(rows(p, 'mc-server-todo'), [
      [
        'Restart the server',
        '9 days',
        'An installed update starts to work after a restart. MyClash stops for a few minutes.',
      ],
      ['Update Docker', '3 days', 'It restarts every part of MyClash: choose a quiet moment.'],
    ]);
    assert.deepEqual(pills(p, 'mc-server-todo'), [['9 days', 'mc-pill mc-warn']]);
    assert.deepEqual(cells(p), [
      ['12 %', 'Load 0.3 on 4 processors'],
      ['41 %', '3.3 of 8.1 GB in use'],
      ['82 %', '24.6 GB free of 79 GB'],
      ['7 days', 'Since 16 Dec, 06:05'],
    ]);
    assert.deepEqual(rows(p, 'mc-server-logins'), [
      ['ann', 'listed key', '4', '21 Dec, 22:05', '203.0.x.x'],
    ]);
    assert.equal(
      said(p, 'server-counts'),
      'Failed attempts: 1 240. Addresses banned in the last 24 hours: 37. Both are normal for a server on the internet.',
    );
    assert.equal(said(p, 'server-at'), 'Read 23 Dec, 06:05 (Paris).');
    assert.deepEqual([said(p, 'server-unread'), said(p, 'server-pending')], ['', '']);
    assert.deepEqual([menu(p), shown(p), p.errors], [['2', true], [], []]);
  });

  it('most mornings are one sentence: no table of things to do, no count', () => {
    const p = page(quietAnswer());
    assert.equal(said(p, 'server-lead'), 'Nothing to do on the server.');
    assert.equal(table(p, 'mc-server-todo').closest('.mc-scroll').hidden, true);
    assert.deepEqual(menu(p), ['', false]);
    assert.equal(p.$('#host .mc-server .mc-warn'), null);
  });

  it('something to do that can wait is a count with no colour', () => {
    const p = page(serverAnswer((a) => (a.state.restart.needed = false)));
    assert.equal(said(p, 'server-lead'), '1 thing to do on the server.');
    assert.deepEqual(menu(p), ['1', false]);
  });

  it('security updates that wait for their turn are a plain line', () => {
    const p = page(
      quietAnswer((a) => {
        a.state.updates.packages = [{ name: 'openssl', kind: 'security', since: hoursAgo(0) }];
      }),
    );
    assert.equal(said(p, 'server-lead'), 'Nothing to do on the server.');
    assert.equal(
      said(p, 'server-pending'),
      '1 security update waits: the server installs it by itself, once a day.',
    );
  });

  it('names what was not read, and never shows a 0 for it', () => {
    const p = page(
      quietAnswer((a) => {
        a.state.updates = { read: 'failed' };
        Object.assign(a.state.machine, { cpuPercent: null, load: null, bootedAt: null });
        Object.assign(a.logins, { failures: null, bans: null });
      }),
    );
    assert.equal(said(p, 'server-lead'), 'Nothing to do in what was read.');
    assert.equal(said(p, 'server-unread'), 'Not read: the updates.');
    assert.deepEqual(cells(p)[0], ['not read', 'not read']);
    assert.deepEqual(cells(p)[3], ['not read', 'not read']);
    assert.match(said(p, 'server-counts'), /^Failed attempts: not read\. .*: not read\./u);
    assert.deepEqual(menu(p), ['?', false]);
  });

  it('the sign-ins not read: said in the table’s place, never "nobody"', () => {
    const p = page(quietAnswer((a) => (a.logins = { read: 'failed' })));
    assert.deepEqual(rows(p, 'mc-server-logins'), [['Not read: who signed in is not known.']]);
    assert.equal(said(p, 'server-counts'), '');
    const nobody = page(quietAnswer((a) => (a.logins.rows = [])));
    assert.deepEqual(rows(nobody, 'mc-server-logins'), [['Nobody signed in.']]);
  });

  it('says since when it looked, when the log starts later than a week ago', () => {
    assert.equal(said(page(), 'server-since'), 'The last 7 days.');
    const p = page(serverAnswer((a) => (a.logins.since = hoursAgo(50))));
    assert.equal(said(p, 'server-since'), 'Since 21 Dec, 04:05, when the server’s log starts.');
  });

  it('says "Not read" before the redeploy; the machine’s identity stays below', () => {
    const failed = page(null);
    assert.deepEqual([shown(failed), menu(failed)], [['failed'], ['?', false]]);
    assert.equal(failed.$('#host .mc-server').hidden, true);
    assert.ok(rows(failed, 'mc-host-table').length > 3);

    const old = snapshotOf(calm(), ALL_ON);
    delete old.server;
    const missing = open('host', { snapshot: old, cve: CVE });
    assert.deepEqual([shown(missing), menu(missing)], [['missing'], ['', false]]);
    assert.deepEqual([failed.errors, missing.errors], [[], []]);
  });
});

describe('a sign-in that is not on the list', () => {
  const strange = (more = {}) =>
    quietAnswer((a) => (a.logins.rows = [{ ...MALLORY, ...more }, ANN]));

  it('is the first line, in red, and marked in the table', () => {
    const p = page(strange());
    assert.equal(said(p, 'server-lead'), 'A sign-in to the server is not on your list.');
    assert.equal(p.$('#host [data-draw="server-lead"]').classList.contains('mc-tone-bad'), true);
    // The class alone paints nothing: a page with no style for it reads as an ordinary morning.
    const css = readFileSync(
      new URL('../.claude/skills/myclash-ops/dashboard/mc.css', import.meta.url),
      'utf8',
    );
    assert.match(css, /\.mc-use-lead\.mc-tone-bad \{\s*color: var\(--mc-tone\);/u);
    assert.deepEqual(rows(p, 'mc-server-logins')[0], [
      'mallory',
      'password, not on your list',
      '1',
      '23 Dec, 04:05',
      '198.51.x.x',
    ]);
    assert.deepEqual(pills(p, 'mc-server-logins'), [
      ['password, not on your list', 'mc-pill mc-bad'],
    ]);
    assert.deepEqual(menu(p), ['1', true]);
  });

  it('after 26 hours it stays marked in the table, and nothing else is red', () => {
    const p = page(strange({ last: hoursAgo(27) }));
    assert.equal(said(p, 'server-lead'), 'Nothing to do on the server.');
    assert.equal(p.$('#host [data-draw="server-lead"]').classList.contains('mc-tone-bad'), false);
    assert.equal(pills(p, 'mc-server-logins').length, 1);
    assert.deepEqual(menu(p), ['', false]);
  });

  it('an account whose name cannot be read, and no list at all', () => {
    const odd = page(strange({ account: null, from: null, last: null }));
    assert.deepEqual(rows(odd, 'mc-server-logins')[0].slice(0, 1), ['an unreadable name']);
    const unset = page(
      quietAnswer((a) => {
        a.logins.listSet = false;
        a.logins.rows = [{ ...ANN, known: null, how: 'key' }];
      }),
    );
    assert.deepEqual(rows(unset, 'mc-server-logins')[0].slice(0, 2), ['ann', 'key']);
    assert.deepEqual(pills(unset, 'mc-server-logins'), []);
    assert.equal(rows(unset, 'mc-server-todo')[0][0], 'Set the list of known sign-ins');
  });

  it('turns the Overview red, told or not, and says why (ruling 1629)', () => {
    for (const told of [false, true]) {
      const p = page(strange({ told }), 'overview', NO_CVE);
      const got = badge(p);
      // No cell is red for it: the ring's Other arc is.
      assert.equal(row(p, 'hub').other, 'bad');
      assert.deepEqual(got, {
        word: 'Check it',
        tone: 'bad',
        why: 'a sign-in to the server is not on your list',
      });
    }
  });

  it('the sign-ins not read, or the whole route: the Overview is not "Healthy"', () => {
    const blind = quietAnswer((a) => (a.logins = { read: 'failed' }));
    for (const answer of [blind, null]) {
      assert.deepEqual(badge(page(answer, 'overview', NO_CVE)), {
        word: 'Degraded',
        tone: 'warn',
        why: 'not read: who signed in to the server',
      });
    }
    // A snapshot from before the page never asked.
    const old = snapshotOf(calm(), ALL_ON);
    delete old.server;
    assert.equal(badge(open('overview', { snapshot: old, cve: NO_CVE })).word, 'Healthy');
  });

  it('a stranger on a server that is down: down, and both are said', () => {
    const round = calm();
    round['runtime-health.json'].database.status = 'critical';
    round['server.json'] = strange();
    const got = badge(open('overview', { snapshot: snapshotOf(round, ALL_ON), cve: NO_CVE }));
    assert.equal(got.word, 'Down');
    assert.match(got.why, /critical.*a sign-in to the server is not on your list/u);
  });

  it('a restart that waits for weeks does not touch the Overview', () => {
    const quiet = badge(page(quietAnswer(), 'overview', NO_CVE));
    assert.deepEqual(badge(page(serverAnswer(), 'overview', NO_CVE)), quiet);
    assert.equal(quiet.word, 'Healthy');
  });
});
