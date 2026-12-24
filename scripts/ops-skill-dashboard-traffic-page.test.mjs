/**
 * The Web traffic page (ops dashboard spec, slice 8, rulings 1633-1640): the first lines, four figures,
 * three charts on one time line, the year, the sites, and what it says when there is nothing to say.
 * Through the shared harness.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ALL_ON, NO_CVE, calm } from './lib/ops-dashboard-overview-fixture.mjs';
import { DIR, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';
import { PEAK, STRAIN, calmAnswer, hourAgo, trafficAnswer } from './lib/ops-traffic-fixture.mjs';

const page = (answer = trafficAnswer(), hash = 'traffic') => {
  const round = calm();
  if (answer !== undefined) round['traffic.json'] = answer;
  return open(hash, { snapshot: snapshotOf(round, ALL_ON), cve: NO_CVE });
};
const said = (p, name) => text(p.$(`#traffic [data-draw="traffic-${name}"]`));
const cells = (p) =>
  [...p.document.querySelectorAll('#mc-traffic-cells .mc-cell')].map((el) => [
    text(el.querySelector('.mc-big')),
    text(el.querySelector('.mc-cell-text')),
    /mc-tone-(\w+)/u.exec(el.className)?.[1] ?? null,
  ]);
const rows = (p, id) => [...p.$(`#${id}`).tBodies[0].rows].map((tr) => [...tr.cells].map(text));
const chart = (p, figure) => p.$(`#traffic [data-draw="traffic-chart"][data-figure="${figure}"]`);
const tips = (p) =>
  ['requests', 'cpu', 'slow'].map((figure) => text(chart(p, figure).querySelector('.mc-hist-tip')));
const slotOf = (hour) => 167 - (Date.parse(hourAgo(0)) - Date.parse(hour)) / 3_600_000;

describe('the Web traffic page', () => {
  it('the mockup’s Sunday: how busy it was, and that the server was strained', () => {
    const p = page();
    assert.equal(said(p, 'lead'), 'Busiest hour: Saturday at 10:00, 9 000 requests.');
    assert.equal(
      said(p, 'verdict'),
      'Strained for 12 minutes, Saturday at 10:21: the processor stayed above 85 %.',
    );
    assert.ok(p.$('.mc-traffic-verdict').classList.contains('mc-tone-warn'));
    assert.deepEqual(cells(p), [
      ['9 000', 'requests, Sat 10:00', null],
      ['91 %', 'Memory 58 %', 'warn'],
      ['5 %', 'took longer than 1 second', 'ok'],
      ['3', 'of 9 000 requests', 'ok'],
    ]);
    assert.deepEqual([said(p, 'since'), said(p, 'nearest')], ['', '']);
    assert.equal(said(p, 'at'), 'Read 20 Dec, 06:05 (Paris).');
    assert.deepEqual(p.errors, []);
  });

  it('a week without a strain is green', () => {
    const p = page(calmAnswer());
    assert.equal(said(p, 'verdict'), 'The server coped.');
    assert.ok(p.$('.mc-traffic-verdict').classList.contains('mc-tone-ok'));
    assert.equal(p.document.querySelector('#traffic .mc-traffic-strained'), null);
  });

  it('has an entry in the menu after History, with no count, and leaves the Overview alone', () => {
    const p = page();
    const entries = [...p.document.querySelectorAll('#mc-nav a')];
    const at = entries.findIndex((a) => a.getAttribute('href') === '#traffic');
    assert.equal(entries[at - 1].getAttribute('href'), '#history');
    assert.equal(entries[at].querySelector('.mc-badge'), null);
    const overview = (answer) => text(page(answer, 'overview').$('#overview'));
    assert.equal(overview(trafficAnswer()), overview(calmAnswer()));
  });
});

describe('the three charts', () => {
  it('draw 168 hours: a strained one, a deploy, and a gap that is not a 0', () => {
    const p = page(
      trafficAnswer((a) => {
        a.hours.find((row) => row.hour === hourAgo(3)).marked = 12;
        a.hours = a.hours.filter((row) => row.hour !== hourAgo(5));
      }),
    );
    const bars = [...chart(p, 'requests').querySelectorAll('.mc-traffic-bar')];
    assert.equal(bars.length, 167);
    const at = (name) =>
      bars.filter((b) => b.classList.contains(name)).map((b) => Math.floor(b.getAttribute('x')));
    assert.deepEqual([at('mc-traffic-strained'), at('mc-traffic-marked')], [[slotOf(PEAK)], [164]]);
    const line = chart(p, 'cpu').querySelector('.mc-hist-line').getAttribute('d');
    assert.equal(line.match(/M/gu).length, 2);
    const limit = (figure) => chart(p, figure).querySelectorAll('.mc-hist-limit').length;
    assert.deepEqual([limit('requests'), limit('cpu'), limit('slow')], [0, 1, 0]);
    assert.equal(p.document.querySelectorAll('#traffic .mc-hist-days > span').length, 7);
  });

  it('say the highest, and all three tell the hour under the pointer', () => {
    const p = page();
    const highest = ['highest 9 000 requests', 'highest 91 %', 'highest 5 %'];
    assert.deepEqual(tips(p), highest);
    const svg = chart(p, 'cpu').querySelector('svg');
    svg.getBoundingClientRect = () => ({ left: 0, width: 168 });
    const point = (type, x) =>
      svg.dispatchEvent(new p.window.MouseEvent(type, { bubbles: true, clientX: x }));
    point('pointermove', slotOf(PEAK) + 0.5);
    assert.deepEqual(tips(p), [
      'Sat 10:00 · 9 000 requests',
      'Sat 10:00 · 91 %',
      'Sat 10:00 · 5 %',
    ]);
    assert.equal(p.document.querySelectorAll('#traffic .mc-hist-hover.mc-on').length, 3);
    // History has its own hours.
    assert.equal(p.document.querySelectorAll('#history .mc-hist-hover.mc-on').length, 0);
    point('pointerleave', 0);
    assert.deepEqual(tips(p), highest);
  });

  it('a calm week looks calm, and each says itself to a screen reader', () => {
    const p = page(calmAnswer((a) => a.hours.forEach((row) => (row.cpu = 2))));
    const [, y] = /M0\.5 (\S+)/u.exec(
      chart(p, 'cpu').querySelector('.mc-hist-line').getAttribute('d'),
    );
    assert.ok(Number(y) > 55, y);
    assert.equal(
      chart(p, 'cpu').querySelector('svg').getAttribute('aria-label'),
      'Processor, 168 hours: the highest is 2 %.',
    );
  });
});

describe('the tables', () => {
  it('the hours, newest first, with what happened in them', () => {
    const p = page(
      trafficAnswer((a) => Object.assign(a.hours.at(-1), { read: 5, marked: 2, sites: null })),
    );
    const all = rows(p, 'mc-traffic-hours');
    assert.equal(all.length, 168);
    assert.deepEqual(all[0], [
      '20 Dec, 06:00',
      '—',
      '12 %',
      '40 %',
      '—',
      '—',
      'deploy or restore, 5 minutes read',
    ]);
    assert.deepEqual(all[167 - slotOf(PEAK)], [
      '19 Dec, 10:00',
      '9 000',
      '91 %',
      '58 %',
      '5 %',
      '3',
      'strained',
    ]);
  });

  it('the busiest days first, 20 at most, and every day by date', () => {
    const p = page(
      trafficAnswer((a) => {
        const [day] = a.days;
        const more = Array.from({ length: 25 }, (_, i) => ({
          ...day,
          day: `2026-10-${String(i + 1).padStart(2, '0')}`,
          peakRequests: i,
          cpu: null,
        }));
        a.days.unshift(...more);
      }),
    );
    const busiest = rows(p, 'mc-traffic-busiest');
    assert.equal(busiest.length, 20);
    assert.deepEqual(busiest[0], [
      'Sat 19 Dec 2026',
      '9 000 at 10:00',
      '90 400',
      '91 %',
      '58 %',
      '1 %',
      '14',
      'strained 12 min',
    ]);
    assert.deepEqual([busiest[1][0], busiest[1].at(-1)], ['Sat 14 Nov 2026', 'coped']);
    const days = rows(p, 'mc-traffic-days');
    assert.equal(days.length, 29);
    assert.deepEqual([days[0][0], days.at(-1)[0]], ['Sun 20 Dec 2026', 'Thu 1 Oct 2026']);
    // A day whose load nobody read is no "coped".
    assert.equal(days.at(-1).at(-1), 'not known');
  });

  it('a day whose requests were not read is not among the busiest, and shows no 0', () => {
    const p = page(calmAnswer((a) => Object.assign(a.days[1], { read: 0, peakHour: null })));
    assert.equal(rows(p, 'mc-traffic-busiest').length, 3);
    const [, , day] = rows(p, 'mc-traffic-days');
    assert.deepEqual([day[0], day[1], day[2], day[6]], ['Fri 18 Dec 2026', '—', '—', '—']);
  });

  it('the sites', () => {
    assert.deepEqual(rows(page(), 'mc-traffic-sites').slice(0, 3), [
      ['Public site', '72 800', '0.6 %', '3'],
      ['API', '36 400', '0 %', '0'],
      ['Admin', '0', '—', '0'],
    ]);
  });
});

describe('when there is little to say', () => {
  const shown = (p) =>
    [...p.document.querySelectorAll('#traffic [data-traffic-when]')]
      .filter((el) => !el.hidden)
      .map((el) => el.dataset.trafficWhen);

  it('the first morning: since when it counts, gaps before, no false verdict', () => {
    const p = page(
      calmAnswer((a) => {
        a.since = hourAgo(2);
        a.hours = a.hours.slice(-3);
        a.days = a.days.slice(-1);
      }),
    );
    assert.equal(said(p, 'since'), 'Counting since Sunday, 20 Dec, 04:00.');
    assert.equal(chart(p, 'requests').querySelectorAll('.mc-traffic-bar').length, 3);
    assert.equal(rows(p, 'mc-traffic-busiest').length, 1);
    assert.deepEqual(p.errors, []);
  });

  it('nothing counted yet: words in place of every figure, no error', () => {
    const p = page(calmAnswer((a) => Object.assign(a, { since: null, hours: [], days: [] })));
    assert.equal(said(p, 'lead'), 'No request was counted yet.');
    assert.equal(said(p, 'verdict'), 'Not known: the load of the server was not read.');
    assert.deepEqual(
      cells(p).map(([big]) => big),
      Array(4).fill('not read'),
    );
    assert.deepEqual(tips(p), Array(3).fill('not read'));
    assert.deepEqual(rows(p, 'mc-traffic-sites'), [['Nothing was counted yet.']]);
    assert.deepEqual(p.errors, []);
  });

  it('not read, or not in the snapshot: one sentence, and no body', () => {
    const failed = page({ read: 'failed' });
    assert.deepEqual([shown(failed), failed.$('.mc-traffic').hidden], [['failed'], true]);
    const snapshot = snapshotOf(calm(), ALL_ON);
    delete snapshot.traffic;
    const missing = open('traffic', { snapshot, cve: NO_CVE });
    assert.deepEqual([shown(missing), missing.$('.mc-traffic').hidden], [['missing'], true]);
    assert.deepEqual([shown(page()), page().$('.mc-traffic').hidden], [[], false]);
  });

  it('a strain that is not in the busiest hour is still the verdict', () => {
    const quiet = {
      ...STRAIN,
      from: hourAgo(40),
      to: hourAgo(39),
      minutes: 60,
      reasons: ['memory'],
    };
    const p = page(calmAnswer((a) => (a.strains = [quiet])));
    assert.match(said(p, 'verdict'), /^Strained for 60 minutes, Friday at 14:00: the memory/u);
  });
});

it('it counts requests: no word of the page says that it counts people', () => {
  const html = readFileSync(`${DIR}/index.html`, 'utf8');
  const section = html.slice(
    html.indexOf('<section id="traffic"'),
    html.indexOf('<section id="activity"'),
  );
  const calcs = html.slice(
    html.indexOf('// Web traffic (slice 8'),
    html.indexOf('// The server under the'),
  );
  assert.ok(section.length > 2000 && calcs.length > 2000);
  assert.doesNotMatch(section, /visitor|reader|people|person|audience/iu);
  // A calc may speak of a screen reader, and the first line of the code says "never people".
  assert.doesNotMatch(
    calcs.replaceAll('screen reader', '').replace('never people', ''),
    /visitor|reader|people|audience/iu,
  );
});
