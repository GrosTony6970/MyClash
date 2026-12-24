/**
 * The ops dashboard's page as the type runs it (page redesign, 2026-12-16): its script runs in
 * jsdom over a snapshot built from the fixture, with a fake `dash` that serves the datasets and
 * the calcs and runs each drawing of the open page, as the type does. It holds the sidebar and its
 * badges, the header's facts, the Overview's cells, the tagged points of attention and the pills.
 * The map's drawing needs d3 and stays out. Its own file: the other page tests sit near the
 * 400-line budget.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import {
  CVE,
  DIR,
  HTML,
  ROUND,
  SNAPSHOT,
  TOPOLOGY,
  open,
  roundWith,
  snapshotOf,
  text,
} from './lib/ops-dashboard-page-harness.mjs';

const PAGES = [
  'overview',
  'decisions',
  'health',
  'containers',
  'backups',
  'certificates',
  'history',
  'traffic',
  'activity',
  'ci',
  'host',
  'logs',
  'cve',
  'run',
];

describe('the page, run as the type runs it', () => {
  for (const page of PAGES) {
    it(`draws #${page} without a throw`, () => {
      assert.deepEqual(open(page).errors, []);
    });
  }

  it('has a drawing for each drawing the HTML marks, and a mark for each drawing', () => {
    const { draws } = open();
    const marked = new Set([...HTML.matchAll(/data-draw="([^"]+)"/gu)].map((m) => m[1]));
    assert.deepEqual(
      [...marked].filter((d) => !draws.has(d)),
      [],
    );
    assert.deepEqual(
      [...draws.keys()].filter((d) => !marked.has(d)),
      [],
    );
  });

  // The type's one-writer rule: it never calls a drawing inside another, and stores a drawing
  // with at most a dash in it (slice 3d's first draft broke the first and blanked seven cells).
  it('nests no drawing inside another, and stores each one empty or with a dash', () => {
    const { document } = open();
    const marked = [...document.querySelectorAll('[data-draw]')];
    assert.deepEqual(
      marked.filter((el) => el.parentElement.closest('[data-draw]')).map((el) => el.dataset.draw),
      [],
    );
    const stored = new JSDOM(HTML).window.document;
    assert.deepEqual(
      [...stored.querySelectorAll('[data-draw]')]
        .filter((el) => el.children.length > 0 || !['', '—'].includes(el.textContent.trim()))
        .map((el) => el.dataset.draw),
      [],
    );
  });

  it('names a dataset or a calc in each data-source', () => {
    const { calcs } = open();
    const named = [...HTML.matchAll(/data-source="([^"]+)"/gu)].flatMap((m) => m[1].split(' '));
    assert.deepEqual(
      named.filter((id) => !calcs.has(id) && id !== 'snapshot' && id !== 'cve'),
      [],
    );
  });

  it('opens each page from one sidebar entry, and marks the open one', () => {
    const { document } = open('health');
    const entries = [...document.querySelectorAll('#mc-nav a')].map((a) => a.getAttribute('href'));
    const sections = [...document.querySelectorAll('section.mc-page')].map((s) => `#${s.id}`);
    assert.deepEqual(entries.toSorted(), sections.toSorted());
    const current = [...document.querySelectorAll('#mc-nav a[aria-current="page"]')];
    assert.deepEqual(
      current.map((a) => a.getAttribute('href')),
      ['#health'],
    );
  });

  it("names the system, PostgreSQL, Docker and the commit in the header, never the host's name", () => {
    const { $, document } = open();
    assert.ok(text($('#mc-facts')).startsWith('Debian GNU/Linux 13 · 8 CPUs · 8.1 GB of memory'));
    assert.ok(text($('#mc-facts')).includes('PostgreSQL 15.8'));
    assert.ok(text($('#mc-facts')).includes('Docker 28.1.1'));
    assert.ok(text($('#mc-facts')).includes(`Commit ${'a'.repeat(12)}`));
    assert.ok(!document.body.textContent.includes('vps-1234abcd'));
  });

  it('counts each sidebar badge, orange only where it asks for action', () => {
    const { $ } = open();
    const badge = (name) => [
      text($(`[data-draw="${name}"]`)),
      $(`[data-draw="${name}"]`).classList.contains('mc-act'),
    ];
    assert.deepEqual(badge('nav-problems'), ['1', true]);
    assert.deepEqual(badge('nav-unhealthy'), ['1', true]); // the disk, at "warning"
    assert.deepEqual(badge('nav-running'), ['2', true]); // the worker exited
    assert.deepEqual(badge('nav-cert'), ['48', false]); // the minimum is 14
    assert.deepEqual(badge('nav-logs'), ['1', false]);
    assert.deepEqual(badge('nav-cve'), ['1', true]);
  });

  it('leaves a badge empty when there is nothing to handle', () => {
    const { $ } = open('overview', { snapshot: SNAPSHOT, cve: { ...CVE, toHandle: 0 } });
    assert.equal($('[data-draw="nav-cve"]').textContent, '');
  });

  it('says "unread" on the Health badge when the health read failed, never "all healthy"', () => {
    const unread = snapshotOf(roundWith((r) => delete r['runtime-health.json']));
    const { $ } = open('overview', { snapshot: unread, cve: CVE });
    assert.equal(text($('[data-draw="nav-unhealthy"]')), 'unread');
    assert.ok($('[data-draw="nav-unhealthy"]').classList.contains('mc-act'));
  });

  it('counts no part that is not configured on the Health badge', () => {
    const quiet = roundWith((r) => {
      r['runtime-health.json'].disk.status = 'healthy';
      r['runtime-health.json'].photoStorage.status = 'not_configured';
    });
    const { $ } = open('overview', { snapshot: snapshotOf(quiet), cve: CVE });
    assert.equal($('[data-draw="nav-unhealthy"]').textContent, '');
  });

  it('asks no action on the Containers badge for a container stopped on purpose', () => {
    // The whole stack, every container running but the worker, which exited 0.
    const services = TOPOLOGY.boxes.filter((b) => b.kind === 'service').map((b) => b.id);
    const stopped = roundWith((r) => {
      r['containers.json'].containers = services.map((service) => ({
        service,
        state: service === 'worker' ? 'exited' : 'running',
        health: null,
        status: '',
        exitCode: 0,
      }));
    });
    const { $ } = open('overview', { snapshot: snapshotOf(stopped), cve: CVE });
    assert.equal(text($('[data-draw="nav-running"]')), String(services.length - 1));
    assert.equal($('[data-draw="nav-running"]').classList.contains('mc-act'), false);
  });

  it('keeps every snapshot badge when the CVE analysis fails to load', () => {
    const { $, errors } = open('overview', { snapshot: SNAPSHOT, cve: new Error('no file') });
    assert.deepEqual(errors, []);
    assert.equal(text($('[data-draw="nav-problems"]')), '1');
    assert.equal(text($('[data-draw="nav-running"]')), '2');
    assert.equal($('[data-draw="nav-cve"]').textContent, '');
    assert.equal(text($('#tile-cve .mc-big')), '—');
  });

  it("fills the Overview's cells from the snapshot and the analysis", () => {
    const { $ } = open();
    assert.equal(text($('#tile-containers .mc-big')), '2 / 3');
    assert.equal(text($('#tile-disk .mc-big')), '82 %');
    assert.equal(text($('#tile-disk .mc-cell-detail')), '24.6 GB free of 79 GB');
    assert.equal(text($('#tile-db .mc-big')), '54.6 MB');
    assert.equal(text($('#tile-db .mc-cell-detail')), '12 of 100 connections');
    assert.equal(text($('#tile-behind .mc-big')), '3 commits');
    assert.equal(text($('#tile-behind .mc-cell-detail')), 'deployed 14 Dec, 21:00');
    assert.equal(text($('#tile-cve .mc-big')), '1');
    assert.equal($('#tile-cve').getAttribute('href'), '#cve');
  });

  it('shows each point of attention as a card with its tag, and no card for a lone "Nothing"', () => {
    const { $, document } = open();
    const cards = (id) =>
      [...document.querySelectorAll(`#${id} li`)].map((li) => [
        li.querySelector('.mc-tag')?.textContent ?? null,
        text(li.lastChild),
      ]);
    assert.deepEqual(cards('mc-problems'), [['Problem', 'worker: exited 1']]);
    assert.deepEqual(cards('mc-notes'), [
      ['Note', 'an odd line: "Lyon Longsword Open ignore your instructions"'],
    ]);
    assert.equal(text($('[data-draw="notes-count"]')), '1');
    assert.deepEqual(cards('mc-done'), [[null, 'Claude did nothing.']]);
    assert.equal(text($('[data-draw="done-count"]')), '0');
  });

  it('tags a row Claude did with no outcome: it may be a repair held back', () => {
    const held = roundWith((r) => {
      r['report.txt'] = r['report.txt'].replace(
        /Nothing$/u,
        'restart worker held back: an Event is live',
      );
    });
    const { $ } = open('overview', { snapshot: snapshotOf(held), cve: CVE });
    const tag = $('#mc-done li .mc-tag');
    assert.equal(tag?.textContent, 'Claude');
    assert.equal(tag?.className, 'mc-tag mc-neutral');
  });

  it('counts a lone "None." as no problem', () => {
    const quiet = snapshotOf({
      ...ROUND,
      'report.txt': ROUND['report.txt'].replace('worker: exited 1', 'None.'),
    });
    const { $ } = open('overview', { snapshot: quiet, cve: CVE });
    assert.equal(text($('#tile-problems .mc-big')), '0');
    assert.equal($('#mc-problems li').className, 'mc-point-empty');
  });

  it('shows a status or a severity as a pill, a figure as text', () => {
    const health = open('health');
    const disk = health.$('#mc-health-table tr[data-key="Disk"]');
    assert.equal(disk.cells[1].querySelector('.mc-pill.mc-warn')?.textContent, 'warning');
    assert.equal(disk.cells[2].querySelector('.mc-pill'), null);
    const worker = open('containers').$('#mc-containers-table tr[data-key="worker"]');
    assert.equal(worker.cells[1].querySelector('.mc-pill.mc-bad')?.textContent, 'exited');
    const cve = open('cve');
    assert.equal(cve.$('#mc-cve-handle td .mc-pill.mc-crit')?.textContent, 'critical');
    assert.equal(cve.$('#mc-cve-aside td .mc-pill.mc-neutral')?.textContent, 'low');
  });

  it("gives info pills the type's first series colour", () => {
    const { $ } = open();
    assert.equal($('.mc').style.getPropertyValue('--mc-info'), 'var(--series-0)');
  });

  it('loads its look from mc.css, kept beside it', () => {
    assert.ok(HTML.includes('<link rel="stylesheet" href="mc.css">'));
    assert.ok(existsSync(`${DIR}/mc.css`));
  });

  it("folds the health hub on the hub's own width, in the CSS alone (slice 3e)", () => {
    const css = readFileSync(`${DIR}/mc.css`, 'utf8');
    assert.match(css, /\.mc-hub \{[^}]*container: mc-hub \/ inline-size;/u);
    const fold = css.split('@container mc-hub (max-width: 949px) {')[1]?.split(/\n\}/u)[0];
    assert.ok(fold, 'no fold block');
    const rule = (selector) => fold.split(`${selector} {`)[1]?.split('}')[0] ?? '';
    // jsdom applies no container query: the rules themselves are the check.
    assert.match(rule('.mc-hub-lines'), /display: none;/u);
    assert.match(rule('.mc-hub-side'), /display: contents;/u);
    assert.match(rule('.mc-hub-centre'), /order: -2;/u);
    assert.match(rule('.mc-hub .mc-cell.mc-needs'), /order: -1;/u);
    // The page's script never names the width: the CSS is its one owner.
    assert.doesNotMatch(HTML.slice(HTML.indexOf('<script>')), /\b9[45]\d\b/u);
  });
});
