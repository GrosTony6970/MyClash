/**
 * The History page and Storage's pace line (ops dashboard spec, slice 4, rulings 1039-1041):
 * the status strip, the two groups of charts, one hover line across all of them, the table for a
 * screen reader, and what the page says with no history. Through the shared harness (jsdom has no
 * layout: a test sets a chart's box where it needs a pointer's position).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CVE, ROUND, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';
import { WEEK, historyAnswer } from './lib/ops-history-fixture.mjs';

const withHistory = (answer) =>
  snapshotOf(answer === undefined ? ROUND : { ...ROUND, 'health-history.json': answer });
const page = (answer = WEEK, hash = 'history') =>
  open(hash, { snapshot: withHistory(answer), cve: CVE });
const chart = (document, figure) =>
  document.querySelector(`#history [data-draw="history-chart"][data-figure="${figure}"]`);
const FIGURES = ['disk', 'db', 'redis', 'conn', 'waiting', 'failed', 'cache', 'query'];

/** Points at slot `i` of 168 on `el`, whose box is 168 px wide from x = 100. */
function pointAt(window, el, i) {
  el.getBoundingClientRect = () => ({
    left: 100,
    top: 0,
    width: 168,
    height: 60,
    right: 268,
    bottom: 60,
  });
  el.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 100 + i + 0.5 }));
}
const hoverAt = (line) => Number(line.getAttribute('x1'));

describe('the History page', () => {
  it('has a page and a sidebar entry after Uptime', () => {
    const { document, errors } = page();
    assert.ok(!document.querySelector('#history').hidden);
    const entries = [...document.querySelectorAll('#mc-nav a')].map((a) => a.getAttribute('href'));
    assert.equal(entries[entries.indexOf('#uptime') + 1], '#history');
    assert.deepEqual(errors, []);
  });

  it('the strip has 168 slots, an empty one per gap, coloured by the page tones', () => {
    const { document } = page();
    const slots = [...document.querySelectorAll('#history .mc-hist-slot')];
    assert.equal(slots.length, 168);
    assert.equal(document.querySelectorAll('#history .mc-hist-slot-empty').length, 3);
    assert.ok(slots[70].classList.contains('mc-warn'));
    assert.ok(slots[0].classList.contains('mc-ok'));
    const down = historyAnswer({
      tweak: (s, h) => Math.floor(h) === 5 && (s.overall = 'unavailable'),
    });
    assert.ok(
      page(down)
        .document.querySelectorAll('#history .mc-hist-slot')[5]
        .classList.contains('mc-bad'),
    );
  });

  it('Filling up then Load, in order', () => {
    const { document } = page();
    const figures = (group) =>
      [...document.querySelectorAll(`#history .mc-hist-${group} [data-draw="history-chart"]`)].map(
        (el) => el.dataset.figure,
      );
    assert.deepEqual(figures('filling'), ['disk', 'db', 'redis']);
    assert.deepEqual(figures('load'), ['conn', 'waiting', 'failed', 'cache', 'query']);
  });

  it('a line breaks at a gap', () => {
    const moves = (doc) =>
      chart(doc, 'disk').querySelector('path.mc-hist-line').getAttribute('d').match(/M/gu).length;
    assert.equal(moves(page().document), 2);
    assert.equal(moves(page(historyAnswer()).document), 1);
  });

  it('the dashed limit line, none for a null limit', () => {
    const { document } = page();
    assert.ok(chart(document, 'disk').querySelector('line.mc-hist-limit'));
    assert.ok(chart(document, 'waiting').querySelector('line.mc-hist-limit'));
    assert.equal(chart(document, 'failed').querySelector('line.mc-hist-limit'), null);
    const noLimit = page(historyAnswer({ limits: { ...WEEK.limits, diskWarnPct: null } })).document;
    assert.equal(chart(noLimit, 'disk').querySelector('line.mc-hist-limit'), null);
  });

  it('under each title: the latest value, since yesterday, and the pace on Filling up only', () => {
    const { document } = page();
    assert.equal(
      text(chart(document, 'disk').querySelector('.mc-hist-now')),
      '79.8 % · +1.4 % since yesterday',
    );
    assert.equal(
      text(chart(document, 'disk').querySelector('.mc-hist-pace')),
      '+1.4 % a day · full around 1 Jan',
    );
    assert.equal(text(chart(document, 'db').querySelector('.mc-hist-pace')), '+120 MB a day');
    assert.equal(text(chart(document, 'redis').querySelector('.mc-hist-pace')), 'steady');
    for (const figure of ['conn', 'waiting', 'failed', 'cache', 'query']) {
      assert.equal(chart(document, figure).querySelector('.mc-hist-pace'), null, figure);
    }
  });

  it('pointing at an hour lines up every chart and the strip; leaving clears it', () => {
    const { document, window } = page();
    const svg = chart(document, 'waiting').querySelector('svg');
    pointAt(window, svg, 70);
    const lines = [...document.querySelectorAll('#history .mc-hist-hover.mc-on')];
    assert.equal(lines.length, 9);
    for (const figure of FIGURES) {
      assert.equal(hoverAt(chart(document, figure).querySelector('line.mc-hist-hover')), 70.5);
    }
    const left = document.querySelector('#history .mc-hist-strip .mc-hist-hover').style.left;
    assert.ok(Math.abs(Number.parseFloat(left) - (70.5 / 168) * 100) < 1e-3, left);
    assert.equal(
      text(chart(document, 'waiting').querySelector('.mc-hist-tip')),
      'Mon 04:00 · 412 waiting',
    );
    assert.equal(text(chart(document, 'disk').querySelector('.mc-hist-tip')), '');
    svg.dispatchEvent(new window.MouseEvent('pointerleave'));
    assert.equal(document.querySelectorAll('#history .mc-hist-hover.mc-on').length, 0);
    assert.equal(text(chart(document, 'waiting').querySelector('.mc-hist-tip')), '');
  });

  it('a tap on a phone shows the hour, and stays when the finger lifts', () => {
    const { document, window } = page();
    const svg = chart(document, 'waiting').querySelector('svg');
    svg.getBoundingClientRect = () => ({
      left: 100,
      top: 0,
      width: 168,
      height: 60,
      right: 268,
      bottom: 60,
    });
    svg.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 170.5 }));
    assert.equal(document.querySelectorAll('#history .mc-hist-hover.mc-on').length, 9);
    assert.equal(
      text(chart(document, 'waiting').querySelector('.mc-hist-tip')),
      'Mon 04:00 · 412 waiting',
    );
    const lift = new window.MouseEvent('pointerleave');
    Object.defineProperty(lift, 'pointerType', { value: 'touch' });
    svg.dispatchEvent(lift);
    assert.equal(document.querySelectorAll('#history .mc-hist-hover.mc-on').length, 9);
  });

  it('pointing at the strip lines up every chart, with no tip', () => {
    const { document, window } = page();
    pointAt(window, document.querySelector('#history .mc-hist-slots'), 12);
    assert.equal(document.querySelectorAll('#history .mc-hist-hover.mc-on').length, 9);
    assert.equal(document.querySelectorAll('#history .mc-hist-tip:not(:empty)').length, 0);
  });

  it('each chart says itself to a screen reader', () => {
    const { document, data } = page();
    const labels = Object.fromEntries(
      structuredClone(data('historyCharts').data).map((c) => [c.figure, c.label]),
    );
    for (const figure of FIGURES) {
      const svg = chart(document, figure).querySelector('svg');
      assert.equal(svg.getAttribute('role'), 'img');
      assert.equal(svg.getAttribute('aria-label'), labels[figure]);
    }
  });

  it('the table holds the hours with a reading, newest first', () => {
    const { document } = page();
    const rows = [...document.querySelectorAll('#mc-history-table tbody tr')];
    assert.equal(rows.length, 165);
    const cells = (tr) => [...tr.cells].map(text);
    assert.deepEqual(cells(rows[0]).slice(0, 3), ['18 Dec, 05:00', 'healthy', '79.8 %']);
    assert.equal(cells(rows[0]).length, 12);
    const jam = rows.find((tr) => cells(tr).includes('412'));
    assert.equal(cells(jam)[1], 'warning');
    assert.equal(cells(jam)[0], '14 Dec, 04:00');
  });

  it('no history: the page says which and draws no chart', () => {
    const older = withHistory(undefined);
    delete older.history;
    const cases = {
      missing: older,
      failed: withHistory(undefined),
      empty: withHistory({ since: null, samples: [], limits: {} }),
    };
    for (const [why, snapshot] of Object.entries(cases)) {
      const { document, errors } = open('history', { snapshot, cve: CVE });
      const shown = [...document.querySelectorAll('#history [data-history-when]')]
        .filter((p) => !p.hidden)
        .map((p) => p.dataset.historyWhen);
      assert.deepEqual(shown, [why], why);
      assert.equal(document.querySelectorAll('#history path.mc-hist-line').length, 0, why);
      assert.ok(document.querySelector('#history .mc-hist-charts').hidden, why);
      assert.deepEqual(errors, [], why);
    }
    const { document } = page();
    assert.ok(
      [...document.querySelectorAll('#history [data-history-when]')].every((p) => p.hidden),
    );
  });
});

describe("Storage's pace line on the Overview", () => {
  it("shows the disk's pace under the bar", () => {
    const { document } = page(WEEK, 'overview');
    assert.equal(
      text(document.querySelector('#tile-disk .mc-cell-pace')),
      '+1.4 % a day · full around 1 Jan',
    );
  });

  it('is empty, never hidden, with no history', () => {
    // A drawing under `hidden` never runs again: the line empties itself instead.
    for (const snapshot of [withHistory(undefined), withHistory('x')]) {
      const { document } = open('overview', { snapshot, cve: CVE });
      const line = document.querySelector('#tile-disk .mc-cell-pace');
      assert.equal(text(line), '');
      assert.equal(line.hidden, false);
    }
  });
});
