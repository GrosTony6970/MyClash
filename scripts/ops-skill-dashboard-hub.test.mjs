/**
 * The health hub (ops dashboard slice 3e, rulings 1036-1038): the general health as a ring in the
 * centre of the Overview, four counted cells on each side feeding it, two new cells (Internet,
 * Uptime) and an "Other" arc for the reasons no coloured cell shows. Its data and its ring; the
 * lines and the hub's place on the page are in ops-skill-dashboard-hub-page.test.mjs.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CVE, ROUND, open, text } from './lib/ops-dashboard-page-harness.mjs';
import {
  ALL_ON,
  HUB,
  allUp,
  calm,
  mockup,
  outside,
  overview,
  row,
} from './lib/ops-dashboard-overview-fixture.mjs';
import { uptimeFeed } from './lib/ops-uptime-feed-fixture.mjs';

const arcOf = (hub, cell) => hub.arcs.find((a) => a.cell === cell);

describe('the two new cells have a tone', () => {
  const tiles = (options, round = calm()) => row(overview(round, options), 'tiles');

  it('Internet by the outside view: answering, failing, split, partly checked, off', () => {
    assert.equal(tiles(outside()).internet, 'ok');
    const failing = outside((r, i) => i === 0 && Object.assign(r, { status: 502 }));
    assert.equal(tiles(failing).internet, 'bad');
    const split = outside((r, i) => i === 0 && (r.addresses = ['203.0.113.8']));
    assert.equal(tiles(split).internet, 'warn');
    const partly = outside(
      (r, i) => i === 0 && Object.assign(r, { status: null, proxyStatus: 403 }),
    );
    assert.equal(tiles(partly).internet, null);
    assert.equal(tiles({ outside: 'off' }).internet, null);
  });

  it('Uptime red with a monitor down, green with none, none with no feed', () => {
    assert.equal(tiles({ uptime: uptimeFeed() }).uptime, 'bad');
    assert.equal(tiles({ uptime: allUp() }).uptime, 'ok');
    assert.equal(tiles({}).uptime, null);
    assert.equal(tiles({ uptime: 'off' }).uptime, null);
  });
});

describe('each reason names its cell', () => {
  it('a part with a cell names it; one with none, a round not done and a failed read name none', () => {
    const round = calm((r) => {
      r['runtime-health.json'].disk.status = 'warning';
      r['runtime-health.json'].redis.status = 'warning';
      r['round.txt'] = '200 versions 900 bytes\nend slow\n';
      delete r['tls.json'];
    });
    const { reasons } = row(overview(round), 'general');
    assert.deepEqual(reasons, [
      { text: 'the round did not finish (slow)', cell: null },
      { text: 'not read: certificates', cell: null },
      { text: 'Redis: warning', cell: null },
      { text: 'Disk: warning', cell: 'disk' },
    ]);
  });
});

describe('the hub', () => {
  it('a calm day: eight green arcs, nothing other, "All 8 fine"', () => {
    const hub = row(overview(calm(), ALL_ON), 'hub');
    assert.equal(hub.state, 'healthy');
    assert.deepEqual(
      hub.arcs.map((a) => a.cell),
      HUB,
    );
    for (const a of hub.arcs) assert.deepEqual([a.tone, a.needs], ['ok', false], a.cell);
    assert.deepEqual(
      [hub.judged, hub.needing, hub.unchecked, hub.count, hub.other, hub.otherLine],
      [8, 0, 0, 'All 8 fine', null, ''],
    );
  });

  it("the mockup's day: Storage and Backups need you, Redis lights the Other arc", () => {
    const hub = row(overview(mockup(), ALL_ON), 'hub');
    assert.equal(hub.state, 'degraded');
    assert.deepEqual(arcOf(hub, 'disk'), { cell: 'disk', tone: 'warn', needs: true });
    assert.deepEqual(arcOf(hub, 'backup'), { cell: 'backup', tone: 'warn', needs: true });
    assert.equal(arcOf(hub, 'db').needs, false);
    assert.deepEqual(
      [hub.count, hub.other, hub.otherLine],
      ['2 of 8 need you', 'warn', '+ 1 other'],
    );
  });

  it('every reason lights an arc: its cell when coloured, else the Other arc', () => {
    const health = (part, status) => (r) => (r['runtime-health.json'][part].status = status);
    const failing = outside((r, i) => i === 0 && Object.assign(r, { status: 502 }));
    // Each day: what changes, the options, each reason's cell, and the Other arc's tone.
    const days = {
      'Redis unavailable': [health('redis', 'unavailable'), ALL_ON, [null], 'warn'],
      'Queues warning': [health('queues', 'warning'), ALL_ON, [null], 'warn'],
      'healthchecks failing': [
        (r) => (r['runtime-health.json'].agentWatcher.state.failing = true),
        ALL_ON,
        [null],
        'warn',
      ],
      'a round not done': [(r) => (r['round.txt'] = 'end slow\n'), ALL_ON, [null], 'warn'],
      'the health read failed': [(r) => delete r['runtime-health.json'], ALL_ON, [null], 'warn'],
      'a problem waiting': [
        (r) => (r['report.txt'] = r['report.txt'].replace('you)\nNothing', 'you)\na')),
        ALL_ON,
        ['problems'],
        null,
      ],
      'a container starting': [
        (r) => (r['containers.json'].containers[2].health = 'starting'),
        ALL_ON,
        ['containers'],
        null,
      ],
      'a certificate under its minimum': [
        (r) => (r['tls.json'].certificates[0].daysUntilExpiry = 13),
        ALL_ON,
        ['certs'],
        null,
      ],
      'a backup failed': [
        (r) => (r['backups.json'].lastBackup.status = 'failed'),
        ALL_ON,
        ['backup'],
        null,
      ],
      'a monitor down': [() => {}, { uptime: uptimeFeed() }, ['uptime'], null],
      'the names split': [
        () => {},
        outside((r, i) => i === 0 && (r.addresses = ['203.0.113.8'])),
        ['internet'],
        null,
      ],
      'a name failing': [() => {}, failing, ['internet'], null],
    };
    for (const [day, [change, options, cells, other]] of Object.entries(days)) {
      const page = overview(calm(change), options);
      const hub = row(page, 'hub');
      assert.deepEqual(
        row(page, 'general').reasons.map((r) => r.cell),
        cells,
        day,
      );
      assert.equal(hub.other, other, day);
      for (const cell of cells.filter(Boolean))
        assert.ok(arcOf(hub, cell).needs, `${day}: ${cell}`);
    }
    // The health read failed: the disk's cell is grey, so its reason lights Other.
    const unread = row(overview(calm(days['the health read failed'][0]), ALL_ON), 'hub');
    assert.equal(arcOf(unread, 'disk').tone, null);
  });

  it('down keeps its own reasons: a crashed container is red, Redis warning lights nothing', () => {
    const round = calm((r) => {
      Object.assign(r['containers.json'].containers[2], {
        state: 'exited',
        health: null,
        exitCode: 1,
      });
      r['runtime-health.json'].redis.status = 'warning';
    });
    const hub = row(overview(round, ALL_ON), 'hub');
    assert.equal(hub.state, 'down');
    assert.deepEqual(arcOf(hub, 'containers'), { cell: 'containers', tone: 'bad', needs: true });
    assert.equal(hub.other, null);
  });

  it('a round that could not reach the server lights the Other arc red', () => {
    const round = calm((r) => (r['round.txt'] = 'unreachable ECONNREFUSED\nend unreachable\n'));
    assert.equal(row(overview(round, ALL_ON), 'hub').other, 'bad');
  });

  it('a cell with no tone is not checked: it leaves the count and is named after it', () => {
    const off = row(overview(calm(), {}), 'hub');
    assert.deepEqual([off.judged, off.unchecked, off.count], [6, 2, 'All 6 fine · 2 not checked']);
    const partly = outside(
      (r, i) => i === 0 && Object.assign(r, { status: null, proxyStatus: 403 }),
    );
    const p = row(overview(mockup(), { ...partly, uptime: allUp() }), 'hub');
    assert.equal(arcOf(p, 'internet').tone, null);
    assert.equal(p.count, '2 of 7 need you · 1 not checked');
    const files = ['runtime-health.json', 'containers.json', 'backups.json', 'tls.json'];
    const nothing = calm((r) => {
      files.forEach((f) => delete r[f]);
      r['report.txt'] = ROUND['report.txt'].replace('worker: exited 1', 'Nothing');
    });
    // The report was read, so Attention is judged: one cell is left, said in the singular.
    assert.equal(row(overview(nothing, {}), 'hub').count, '1 fine · 7 not checked');
    const none = calm((r) => [...files, 'report.txt'].forEach((f) => delete r[f]));
    assert.equal(row(overview(none, {}), 'hub').count, 'Nothing checked');
  });

  it('no report: Attention is not checked, never "0 fine", and the reason says so', () => {
    const page = overview(
      calm((r) => delete r['report.txt']),
      ALL_ON,
    );
    assert.equal(row(page, 'tiles').problems, null);
    assert.equal(text(page.$('#tile-problems .mc-big')), '—');
    assert.deepEqual(row(page, 'general').reasons, [{ text: 'not read: report', cell: null }]);
    const hub = row(page, 'hub');
    assert.deepEqual([hub.count, hub.other], ['All 7 fine · 1 not checked', 'warn']);
  });
});

describe('the ring', () => {
  const ring = (page) => page.$('#mc-health .mc-ring svg');
  const arcs = (page) => [...page.document.querySelectorAll('#mc-health .mc-arc')];
  const has = (el, c) => el.classList.contains(c);
  const toned = (el) => ['ok', 'warn', 'bad'].find((t) => has(el, `mc-tone-${t}`)) ?? null;
  const said = (page, c) => text(page.$(`#mc-health .${c}`));

  it('a calm day: eight green arcs, Other dark, "Healthy", "All 8 fine"', () => {
    const page = overview(calm(), ALL_ON);
    assert.deepEqual(
      arcs(page).map((a) => a.dataset.cell),
      [...HUB, 'other'],
    );
    for (const a of arcs(page).slice(0, 8)) {
      assert.deepEqual([toned(a), has(a, 'mc-needs')], ['ok', false], a.dataset.cell);
    }
    assert.equal(toned(arcs(page)[8]), null);
    assert.equal(said(page, 'mc-ring-word'), 'Healthy');
    assert.equal(toned(page.$('#mc-health .mc-ring-word')), 'ok');
    assert.equal(said(page, 'mc-ring-count'), 'All 8 fine');
    assert.equal(said(page, 'mc-ring-other'), '');
    assert.equal(ring(page).getAttribute('role'), 'img');
    assert.equal(ring(page).getAttribute('aria-label'), 'General health: Healthy. All 8 fine.');
    assert.deepEqual(page.errors, []);
  });

  it('the mockup\'s day: Storage, Backups and Other thick, "Degraded", "+ 1 other"', () => {
    const page = overview(mockup(), ALL_ON);
    const thick = arcs(page)
      .filter((a) => has(a, 'mc-needs'))
      .map((a) => a.dataset.cell);
    assert.deepEqual(thick, ['disk', 'backup', 'other']);
    assert.equal(toned(arcs(page)[8]), 'warn');
    assert.equal(said(page, 'mc-ring-word'), 'Degraded');
    assert.equal(toned(page.$('#mc-health .mc-ring-word')), 'warn');
    assert.equal(said(page, 'mc-ring-count'), '2 of 8 need you');
    assert.equal(said(page, 'mc-ring-other'), '+ 1 other');
    // Only the word wears the tone; the count and the other line stay muted.
    for (const c of ['mc-ring-count', 'mc-ring-other']) {
      assert.equal(toned(page.$(`#mc-health .${c}`)), null, c);
    }
    assert.equal(
      ring(page).getAttribute('aria-label'),
      'General health: Degraded. 2 of 8 need you, and 1 other.',
    );
  });

  it('each arc sits on the side of its cell: Backups from 6°, Attention from 320°', () => {
    const page = overview(calm(), ALL_ON);
    const start = (cell) => page.$(`.mc-arc[data-cell="${cell}"]`).getAttribute('d').split(' A')[0];
    assert.equal(start('backup'), 'M 120.03 14.53');
    assert.equal(start('problems'), 'M 48.29 36.46');
    assert.equal(start('other'), 'M 142.83 200.21');
  });

  it('no snapshot: nine grey arcs, no word, the sentence under it', () => {
    const page = open('overview', { snapshot: null, cve: CVE });
    assert.equal(arcs(page).length, 9);
    assert.ok(arcs(page).every((a) => toned(a) === null && !has(a, 'mc-needs')));
    assert.equal(said(page, 'mc-ring-word'), '');
    assert.equal(said(page, 'mc-ring-count'), '—');
    assert.equal(ring(page).getAttribute('aria-label'), 'General health: unknown.');
    assert.ok(
      [...page.document.querySelectorAll('#mc-health [data-when="none"]')].every(
        (el) => !el.hidden,
      ),
    );
  });
});
