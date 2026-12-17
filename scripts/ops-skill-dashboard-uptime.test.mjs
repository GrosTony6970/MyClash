/**
 * The dashboard's Uptime page and its "Check now" (ops dashboard slice 3c, rulings 1032 and 1033).
 * Uptime: each monitor of the operator's status page as the morning run copied it, with its 90
 * daily bars in UptimeRobot's own colours. "Check now": a link to the ops routine (its address is
 * the store's `links.js`, never the repo), then a wait that ends when a newer snapshot arrives or
 * after 10 minutes. The page's script runs in jsdom through the shared harness.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CVE, ROUND, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';
import { uptimeFeed } from './lib/ops-uptime-feed-fixture.mjs';

const ROUTINE = 'https://claude.ai/code/routines/trig_example';
const withUptime = (uptime, options = {}) => snapshotOf(ROUND, { uptime, ...options });

/** The Uptime page over a feed (or `off` / `failed`). */
const uptimePage = (uptime = uptimeFeed()) =>
  open('uptime', { snapshot: withUptime(uptime), cve: CVE });

describe('the Uptime page', () => {
  it('draws a card per monitor: its name, its state, its ratios and its last time down', () => {
    const { document, errors } = uptimePage();
    const cards = [...document.querySelectorAll('#uptime .mc-card')];
    assert.equal(cards.length, 2);
    const [one, two] = cards;
    assert.equal(text(one.querySelector('h3 > span')), 'example-one.test');
    assert.equal(text(one.querySelector('.mc-pill')), 'up');
    assert.ok(one.querySelector('.mc-pill').classList.contains('mc-ok'));
    assert.match(text(one), /30 days 100\.000 % · 90 days 99\.988 %/u);
    // 04:19 UTC is 06:19 in Paris, the page's clock.
    assert.match(text(one), /last down 6 Oct, 06:19 for 5 min: Incident detected/u);
    assert.equal(text(two.querySelector('.mc-pill')), 'down');
    assert.ok(two.querySelector('.mc-pill').classList.contains('mc-bad'));
    assert.match(text(two), /never down in the feed/u);
    assert.deepEqual(errors, []);
  });

  it("draws 90 bars in UptimeRobot's colours, with a label and the days below 100 % printed", () => {
    const { document } = uptimePage();
    const [one, two] = document.querySelectorAll('#uptime .mc-card');
    const bars = [...one.querySelectorAll('.mc-days .mc-day')];
    assert.equal(bars.length, 90);
    assert.equal(one.querySelectorAll('.mc-day-ok').length, 89);
    const blue = one.querySelector('.mc-day-info');
    assert.equal(blue.dataset.day, '2026-10-06');
    const strip = one.querySelector('.mc-days');
    assert.equal(strip.getAttribute('role'), 'img');
    assert.equal(strip.getAttribute('aria-label'), '90 days: 89 at 100 %, 1 below');
    assert.match(text(one), /Days below 100 %: 6 Oct 99\.648 %/u);
    assert.match(text(two), /Days below 100 %: none/u);
  });

  it('prints the day a pointer is on, under its strip', () => {
    const { document, window } = uptimePage();
    const card = document.querySelector('#uptime .mc-card');
    card
      .querySelector('[data-day="2026-10-06"]')
      .dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    assert.equal(text(card.querySelector('.mc-day-line')), '6 Oct: 99.648 %');
  });

  it('colours a bar whose colour word it does not know as unknown, never as a fault', () => {
    const feed = uptimeFeed();
    feed.data[0].dailyRatios[0].color = 'purple';
    const { document } = uptimePage(feed);
    const first = document.querySelector('#uptime .mc-day');
    assert.equal(first.className, 'mc-day mc-day-unknown');
  });

  it('counts the monitors up, down and paused, and says when it read them', () => {
    const { $ } = uptimePage();
    assert.equal(text($('#uptime [data-draw="uptime-up"]')), '1');
    assert.equal(text($('#uptime [data-draw="uptime-down"]')), '1');
    assert.equal(text($('#uptime [data-draw="uptime-paused"]')), '0');
    assert.equal(text($('#uptime [data-draw="uptime-at"]')), '15 Dec, 06:10');
  });

  it('says the run has no page id when the part is off, and "not read" when it failed', () => {
    const off = uptimePage('off');
    assert.match(
      text(off.$('#uptime [data-draw="uptime-monitors"]')),
      /Not set up: the run has no status page id/u,
    );
    assert.equal(text(off.$('#uptime [data-draw="uptime-up"]')), '—');
    const failed = uptimePage('failed');
    assert.match(
      text(failed.$('#uptime [data-draw="uptime-monitors"]')),
      /Not read: the run could not read the status page/u,
    );
  });

  it('says the next run reads it, on a snapshot made before the feed existed', () => {
    const { uptime: _none, ...older } = withUptime(uptimeFeed());
    const { $ } = open('uptime', { snapshot: older, cve: CVE });
    assert.match(
      text($('#uptime [data-draw="uptime-monitors"]')),
      /Not in this snapshot: the next run reads the status page/u,
    );
  });

  it('says so in place when the snapshot failed to load', () => {
    const { $ } = open('uptime', { snapshot: new Error('gone'), cve: CVE });
    assert.equal(
      text($('#uptime [data-draw="uptime-monitors"]')),
      'This part could not be loaded.',
    );
  });

  it('is a page of the sidebar', () => {
    const { $ } = uptimePage();
    assert.equal($('#uptime').hidden, false);
    assert.equal($('.mc-nav a[href="#uptime"]').getAttribute('aria-current'), 'page');
  });
});

/** A page with a routine link, its timers held by the test: `tick()` runs the one set. */
const START = Date.parse('2026-12-15T06:10:00Z');

function checkPage(snapshot = withUptime('off'), links = { routine: ROUTINE }) {
  const datasets = { snapshot, cve: CVE };
  const page = open('overview', datasets, { links });
  const timers = new Map();
  let next = 1;
  page.window.setInterval = (fn) => {
    timers.set(next, fn);
    return next++;
  };
  page.window.clearInterval = (id) => timers.delete(id);
  // The browser's clock, an hour after the fixture's snapshot (built 2026-12-15 05:10 UTC).
  let now = START;
  page.window.Date.now = () => now;
  const sentence = () => {
    const shown = [...page.document.querySelectorAll('#mc-check [data-when]')].filter(
      (p) => !p.hidden,
    );
    return shown.map((p) => p.dataset.when).join(',');
  };
  return {
    ...page,
    datasets,
    timers,
    sentence,
    at: (ms) => (now = START + ms),
    tick: () => [...timers.values()].forEach((fn) => fn()),
    click: () =>
      page
        .$('#mc-check a')
        .dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true })),
    bar: () => page.$('#mc-check progress'),
  };
}

describe('"Check now"', () => {
  it("opens the routine of the store's links.js in a new tab", () => {
    const { $ } = checkPage();
    const a = $('#mc-check a');
    assert.equal(a.getAttribute('href'), ROUTINE);
    assert.equal(a.getAttribute('target'), '_blank');
    assert.equal(a.getAttribute('rel'), 'noopener');
    assert.equal(text(a), 'Check now');
    assert.match(a.getAttribute('aria-label'), /in a new tab/u);
    assert.equal($('#mc-check').getAttribute('aria-live'), 'polite');
  });

  it('draws nothing without a claude.ai address', () => {
    for (const links of [
      {},
      { routine: 'https://evil.example/claude.ai/' },
      { routine: 'javascript:alert(1)' },
    ]) {
      const { $ } = checkPage(undefined, links);
      assert.equal($('#mc-check a'), null, JSON.stringify(links));
    }
  });

  it('shows no sentence and no bar before a click', () => {
    const page = checkPage();
    assert.equal(page.sentence(), '');
    assert.equal(page.bar(), null);
  });

  it('waits after a click, its bar filling over two minutes and stopping at 95 %', () => {
    const page = checkPage();
    page.click();
    assert.equal(page.sentence(), 'waiting');
    assert.equal(page.bar().value, 0);
    assert.equal(page.timers.size, 1);
    page.at(60_000);
    page.tick();
    assert.equal(page.bar().value, 50);
    page.at(300_000);
    page.tick();
    assert.equal(page.bar().value, 95);
    assert.equal(page.sentence(), 'waiting');
  });

  it('ends on "done" when a newer snapshot arrives, and stops its timer', () => {
    const page = checkPage();
    page.click();
    page.at(70_000);
    page.datasets.snapshot = withUptime('off', { builtAt: '2026-12-15T07:00:00Z' });
    page.tick();
    assert.equal(page.sentence(), 'done');
    assert.equal(text(page.$('#mc-check [data-draw="check-progress"]')), '15 Dec, 08:00 (Paris).');
    assert.equal(page.bar(), null);
    assert.equal(page.timers.size, 0);
  });

  it('clicked before the snapshot loaded, waits on through the first one to load', () => {
    const page = checkPage(new Error('not loaded yet'));
    page.click();
    // A run that ended a minute before the click: inside the clock slack, still no answer to it.
    page.datasets.snapshot = withUptime('off', { builtAt: '2026-12-15T06:09:00Z' });
    page.at(5_000);
    page.tick();
    assert.equal(page.sentence(), 'waiting', 'the snapshot that was there before is no new run');
    page.datasets.snapshot = withUptime('off', { builtAt: '2026-12-15T07:00:00Z' });
    page.tick();
    assert.equal(page.sentence(), 'done');
  });

  it('waits on through a snapshot built before the click (one the browser kept, then refreshed)', () => {
    // Live check, 2026-12-17: the page first showed an older snapshot, the click noted it, and the
    // current one arriving read as "done" with no run.
    const page = checkPage(withUptime('off', { builtAt: '2026-12-14T05:06:00Z' }));
    page.click();
    page.datasets.snapshot = withUptime('off');
    page.at(5_000);
    page.tick();
    assert.equal(page.sentence(), 'waiting', 'the current snapshot is older than the click');
    page.datasets.snapshot = withUptime('off', { builtAt: '2026-12-15T06:11:10Z' });
    page.at(75_000);
    page.tick();
    assert.equal(page.sentence(), 'done', 'the run started by the click');
  });

  it('takes a run whose clock is a little behind the browser', () => {
    const page = checkPage();
    page.click();
    page.datasets.snapshot = withUptime('off', { builtAt: '2026-12-15T06:09:00Z' });
    page.at(60_000);
    page.tick();
    assert.equal(page.sentence(), 'done');
  });

  it('stays late when a snapshot comes in after it gave up', () => {
    const page = checkPage();
    page.click();
    page.at(600_001);
    page.tick();
    page.datasets.snapshot = withUptime('off', { builtAt: '2026-12-16T05:06:00Z' });
    page.redraw('check-progress');
    assert.equal(page.sentence(), 'late');
  });

  it('does not end on the same snapshot loaded again', () => {
    const page = checkPage();
    page.click();
    page.datasets.snapshot = withUptime('off');
    page.at(30_000);
    page.tick();
    assert.equal(page.sentence(), 'waiting');
  });

  it('ends on "late" after 10 minutes with no new snapshot, and stops its timer', () => {
    const page = checkPage();
    page.click();
    page.at(600_001);
    page.tick();
    assert.equal(page.sentence(), 'late');
    assert.equal(page.bar(), null);
    assert.equal(page.timers.size, 0);
  });

  it('starts again on a second click, with one timer', () => {
    const page = checkPage();
    page.click();
    page.at(30_000);
    page.click();
    assert.equal(page.timers.size, 1, 'a click while waiting keeps one timer');
    assert.equal(page.bar().value, 0, 'the wait starts again');
    page.at(600_001 + 30_000);
    page.tick();
    page.click();
    assert.equal(page.sentence(), 'waiting');
    assert.equal(page.timers.size, 1);
  });
});
