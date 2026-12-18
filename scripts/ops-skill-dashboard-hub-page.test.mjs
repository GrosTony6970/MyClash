/**
 * The health hub's lines and its place on the page (ops dashboard slice 3e, rulings 1036-1038):
 * one line from each counted cell to its arc, the hub's order, the two new cells, the "Needs you"
 * mark and the Internet cell's scroll. The data and the ring are in ops-skill-dashboard-hub.test.mjs.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CVE, open, text } from './lib/ops-dashboard-page-harness.mjs';
import {
  ALL_ON,
  HUB,
  NO_CVE,
  calm,
  mockup,
  outside,
  overview,
  row,
  toneOf,
} from './lib/ops-dashboard-overview-fixture.mjs';

describe('the lines', () => {
  /** The page with the boxes a browser would lay out: jsdom has none. */
  const laidOut = (round) => {
    const page = overview(round, ALL_ON);
    const rect = (left, top, width, height) => () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    });
    page.$('#mc-hub .mc-hub-lines').getBoundingClientRect = rect(0, 0, 1000, 600);
    page.$('#mc-health .mc-ring svg').getBoundingClientRect = rect(390, 190, 220, 220);
    // The centre column, 56 px from each side's cells: the lines bend in that gap.
    page.$('#mc-health').getBoundingClientRect = rect(356, 0, 288, 600);
    HUB.forEach((cell, i) => {
      page.$(`#tile-${cell}`).getBoundingClientRect = rect(
        i < 4 ? 0 : 700,
        150 * (i % 4),
        300,
        140,
      );
    });
    return page;
  };
  const paths = (page) => [...page.document.querySelectorAll('#mc-hub .mc-hub-lines path')];
  const d = (page, cell) =>
    page.$(`#mc-hub .mc-hub-lines path[data-cell="${cell}"]`).getAttribute('d');

  it('one line per counted cell, from its inner edge to its arc, measured in the next frame', () => {
    const page = laidOut(calm());
    page.redraw('hub-lines');
    assert.equal(paths(page).length, 0);
    page.frame();
    assert.deepEqual(
      paths(page).map((p) => p.dataset.cell),
      HUB,
    );
    // Each bends in the gap, never in the centre column: row 0 at a fifth of it, row 3 at four.
    assert.equal(d(page, 'problems'), 'M 300 70 H 311.2 V 206.1 H 460.1');
    assert.equal(d(page, 'db'), 'M 300 520 H 344.8 V 374.6 H 430.4');
    assert.equal(d(page, 'backup'), 'M 700 70 H 688.8 V 206.1 H 539.9');
    assert.equal(page.$('#mc-hub .mc-hub-lines').getAttribute('aria-hidden'), 'true');
    assert.deepEqual(page.errors, []);
  });

  it("a line that needs you takes its cell's colour and is drawn last", () => {
    const page = laidOut(mockup());
    page.redraw('hub-lines');
    page.frame();
    const last = paths(page).slice(-2);
    assert.deepEqual(
      last.map((p) => p.dataset.cell),
      ['disk', 'backup'],
    );
    for (const p of last) assert.equal(p.getAttribute('class'), 'mc-line mc-tone-warn mc-needs');
    const db = page.$('#mc-hub .mc-hub-lines path[data-cell="db"]');
    assert.equal(db.getAttribute('class'), 'mc-line mc-tone-ok');
  });

  it('folded (the CSS hides the overlay), no line is left', () => {
    const page = laidOut(calm());
    page.redraw('hub-lines');
    page.frame();
    assert.equal(paths(page).length, 8);
    page.$('#mc-hub .mc-hub-lines').style.display = 'none';
    page.redraw('hub-lines');
    page.frame();
    assert.equal(page.$('#mc-hub .mc-hub-lines').children.length, 0);
    // Drawn wide, then folded before the frame ran: the late frame leaves no stale line.
    page.$('#mc-hub .mc-hub-lines').style.display = '';
    page.redraw('hub-lines');
    page.$('#mc-hub .mc-hub-lines').style.display = 'none';
    page.redraw('hub-lines');
    page.frame();
    assert.equal(page.$('#mc-hub .mc-hub-lines').children.length, 0);
  });

  it('no snapshot, no line; nor with no box to draw in (a hidden page)', () => {
    const page = open('overview', { snapshot: null, cve: CVE });
    // A box to draw in, so only the missing hub stops the lines.
    const lines = page.$('#mc-hub .mc-hub-lines');
    lines.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 600 });
    page.redraw('hub-lines');
    page.frame();
    assert.equal(page.$('#mc-hub .mc-hub-lines').children.length, 0);
    assert.deepEqual(page.errors, []);
    const hidden = overview(calm(), ALL_ON);
    hidden.frame();
    assert.equal(hidden.$('#mc-hub .mc-hub-lines').children.length, 0);
  });
});

describe('the hub on the page', () => {
  const ids = (page, selector) => [...page.document.querySelectorAll(selector)].map((el) => el.id);
  const before = (a, b) => Boolean(a.compareDocumentPosition(b) & 4);
  const mark = (page, id) => page.$(`#${id} .mc-needs-mark`);

  it('four cells on the left, four on the right, the ring between, Deploy and Security below', () => {
    const page = overview(calm(), ALL_ON);
    const tile = (keys) => keys.map((k) => `tile-${k}`);
    assert.deepEqual(ids(page, '#mc-hub .mc-hub-left > .mc-cell'), tile(HUB.slice(0, 4)));
    assert.deepEqual(ids(page, '#mc-hub .mc-hub-right > .mc-cell'), tile(HUB.slice(4)));
    const centre = page.$('#mc-hub #mc-health');
    assert.ok(before(page.$('.mc-hub-left'), centre) && before(centre, page.$('.mc-hub-right')));
    for (const id of ['tile-behind', 'tile-cve']) {
      assert.equal(page.$(`#mc-hub #${id}`), null, id);
      assert.ok(before(page.$('#mc-hub'), page.$(`#${id}`)), id);
    }
    assert.equal(text(page.$('#mc-hub + .mc-eyebrow')), 'Not counted in the health');
    assert.deepEqual(page.errors, []);
  });

  it("the new cells' figures, tones and links", () => {
    const page = overview(calm(), ALL_ON);
    const names = ALL_ON.outside.names.length;
    assert.equal(text(page.$('#tile-internet .mc-big')), `${names} / ${names}`);
    assert.equal(page.$('#tile-internet').getAttribute('href'), '#certificates');
    assert.equal(toneOf(page, 'tile-internet'), 'ok');
    // A name that does not answer leaves the count of those that do.
    const failing = outside((r, i) => i === 0 && Object.assign(r, { status: 502 }));
    const one = overview(calm(), failing);
    assert.equal(text(one.$('#tile-internet .mc-big')), `${names - 1} / ${names}`);
    assert.equal(text(page.$('#tile-uptime .mc-big')), '2 / 2');
    assert.equal(page.$('#tile-uptime').getAttribute('href'), '#uptime');
    assert.equal(toneOf(page, 'tile-uptime'), 'ok');
    const off = overview(calm(), {});
    for (const id of ['tile-internet', 'tile-uptime']) {
      assert.equal(text(off.$(`#${id} .mc-big`)), '— / —', id);
      assert.equal(toneOf(off, id), null, id);
    }
  });

  it("a cell that needs you glows and says so; one that doesn't, not", () => {
    const page = overview(mockup(), ALL_ON);
    for (const id of ['tile-disk', 'tile-backup']) {
      assert.ok(page.$(`#${id}`).classList.contains('mc-needs'), id);
      assert.equal(mark(page, id).hidden, false, id);
      assert.equal(text(mark(page, id)), 'Needs you');
    }
    assert.equal(page.$('#tile-db').classList.contains('mc-needs'), false);
    assert.equal(mark(page, 'tile-db').hidden, true);
  });

  it('Security needs you while the ring says Healthy (ruling 1038); Deploy never', () => {
    const page = overview(calm(), ALL_ON);
    assert.equal(row(page, 'general').state, 'healthy');
    assert.ok(page.$('#tile-cve').classList.contains('mc-needs'));
    assert.equal(mark(page, 'tile-cve').hidden, false);
    assert.equal(mark(page, 'tile-behind'), null);
    const none = overview(calm(), ALL_ON, NO_CVE);
    assert.equal(mark(none, 'tile-cve').hidden, true);
  });

  it('the Internet cell opens the Certificates page at its outside table', async () => {
    const page = overview(calm(), ALL_ON);
    const scrolled = [];
    page.window.Element.prototype.scrollIntoView = function record() {
      scrolled.push(this.id);
    };
    const changed = new Promise((resolve) =>
      page.window.addEventListener('hashchange', resolve, { once: true }),
    );
    page
      .$('#tile-internet')
      .dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await changed;
    assert.equal(page.$('#certificates').hidden, false);
    assert.deepEqual(scrolled, ['mc-outside-table']);
  });
});
