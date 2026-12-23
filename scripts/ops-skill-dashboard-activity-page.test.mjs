/**
 * The Activity page (ops dashboard spec, slice 6, rulings 1606-1609, 1612, 1613), through the shared
 * harness: is MyClash being used, in one sentence, then seven cards of 12 weeks.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ACTIVITY, activityWith, weeks } from './lib/ops-activity-fixture.mjs';
import { ALL_ON, badge, calm } from './lib/ops-dashboard-overview-fixture.mjs';
import { CVE, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';

/** The page over a calm round with this `activity` answer (`null`: none). */
const page = (answer = ACTIVITY, hash = 'activity') => {
  const round = calm();
  if (answer) round['activity.json'] = answer;
  return open(hash, { snapshot: snapshotOf(round, ALL_ON), cve: CVE });
};
const draw = (p, name) => text(p.$(`#activity [data-draw="${name}"]`));
const card = (p, id) => p.$(`#activity [data-series="${id}"]`);
const bars = (p, id) => [...card(p, id).querySelectorAll('.mc-use-bar')];
const kinds = (p, id) =>
  bars(p, id)
    .map((b) =>
      b.classList.contains('mc-use-none') ? '.' : b.classList.contains('mc-use-zero') ? '0' : '#',
    )
    .join('');
const heights = (p, id) => bars(p, id).map((b) => b.style.height);
const cells = (p) =>
  [...p.document.querySelectorAll('#mc-use-cells .mc-cell')].map((c) => [
    text(c.querySelector('.mc-cell-label')),
    text(c.querySelector('.mc-big')),
    text(c.querySelector('.mc-cell-text')),
  ]);
const quiet = (change = () => {}) =>
  activityWith((a) => {
    for (const id of Object.keys(a.weeks)) a.weeks[id] = weeks();
    change(a);
  });

describe('the first line', () => {
  const lead = (answer) => draw(page(answer), 'activity-lead');

  it('names at most three figures, and Matches always keep a place', () => {
    assert.equal(
      lead(ACTIVITY),
      'Yes: 34 Fighters registered, 17 new accounts and 112 Matches in the last 7 days.',
    );
    const noMatch = activityWith((a) => (a.weeks.matches = weeks()));
    assert.equal(
      lead(noMatch),
      'Yes: 34 Fighters registered, 17 new accounts and 1 new organization in the last 7 days.',
    );
  });

  for (const [id, n, words] of [
    ['registrations', 1, '1 Fighter registered'],
    ['accounts', 1, '1 new account'],
    ['organizations', 2, '2 new organizations'],
    ['events', 1, '1 new Event'],
    ['tournaments', 2, '2 new Tournaments'],
    ['matches', 1, '1 Match'],
    ['matches', 1480, '1 480 Matches'],
    ['exchanges', 1, '1 Exchange'],
  ]) {
    it(`any one figure is enough for a yes: ${words}`, () => {
      assert.equal(
        lead(quiet((a) => (a.weeks[id] = weeks({ 11: n })))),
        `Yes: ${words} in the last 7 days.`,
      );
    });
  }

  it('quiet: says so, and when something last happened', () => {
    const answer = quiet((a) => {
      a.weeks.events = weeks({ 3: 1 });
      a.weeks.exchanges = weeks({ 9: 4, 1: 2 });
    });
    assert.equal(
      lead(answer),
      'Quiet: nothing new in the last 7 days. Something last happened between 24 Nov and 1 Dec.',
    );
    assert.equal(
      lead(quiet()),
      'Quiet: nothing new in the last 7 days, nor in the 11 weeks before.',
    );
  });

  it('just after a wipe: nothing yet, which is no quiet year', () => {
    const answer = quiet((a) => (a.since = '2026-12-14T09:00:00.000Z'));
    assert.equal(lead(answer), 'Quiet: nothing new yet.');
  });

  it('never says quiet over a figure it did not read', () => {
    const answer = quiet((a) => (a.weeks.matches = null));
    assert.equal(lead(answer), 'Not every figure could be read, and the others are 0.');
    const known = quiet((a) => {
      a.weeks.matches = null;
      a.weeks.accounts = weeks({ 11: 3 });
    });
    assert.equal(lead(known), 'Yes: 3 new accounts in the last 7 days.');
  });
});

describe('the lines under it', () => {
  it('people coming back, in one number', () => {
    const people = (n) => draw(page(activityWith((a) => (a.activePeople = n))), 'activity-people');
    assert.equal(people(18), '18 people used MyClash with an account in the last 7 days.');
    assert.equal(people(1), '1 person used MyClash with an account in the last 7 days.');
    assert.equal(people(0), 'Nobody used MyClash with an account in the last 7 days.');
    assert.equal(people(null), 'How many people used MyClash with an account was not read.');
  });

  it('since when it counts, only when that is within the 12 weeks', () => {
    const since = (at) => draw(page(activityWith((a) => (a.since = at))), 'activity-since');
    assert.equal(since('2026-12-04T20:16:06.000Z'), 'Counting since Fri 4 Dec.');
    assert.equal(since('2026-02-01T09:00:00.000Z'), '');
    assert.equal(since(null), '');
  });

  it('says what is not counted (ruling 1612)', () => {
    const p = page();
    assert.match(text(p.$('#activity')), /Teams and Workshop enrolments are not counted here/u);
    assert.match(text(p.$('#activity')), /Test Events are left out/u);
  });
});

describe('the seven cards', () => {
  it('each has its name, its number and 12 bars that end now', () => {
    const p = page();
    assert.deepEqual(
      [...p.document.querySelectorAll('#activity .mc-hist-card')].map((c) => [
        text(c.querySelector('h4')),
        text(c.querySelector('.mc-use-now')),
      ]),
      [
        ['Fighters registered by organizers', '34'],
        ['New accounts', '17'],
        ['Organizations', '1'],
        ['Events', '1'],
        ['Tournaments', '2'],
        ['Matches completed', '112'],
        ['Exchanges', '760'],
      ],
    );
    assert.equal(kinds(p, 'registrations'), '0000000#####');
    assert.ok(bars(p, 'registrations').at(-1).classList.contains('mc-use-last'));
    assert.equal(p.document.querySelectorAll('.mc-use-last').length, 7);
    assert.deepEqual(p.errors, []);
  });

  it('each card scales its own bars from 0', () => {
    const p = page();
    // 41, 66, 38, 12 and 34 Fighters, against 66.
    assert.deepEqual(heights(p, 'registrations').slice(7), ['62%', '100%', '58%', '18%', '52%']);
    assert.deepEqual(heights(p, 'matches').slice(9), ['100%', '', '53%']);
    // One of a thousand is still a mark one can see.
    const tiny = page(activityWith((a) => (a.weeks.matches = weeks({ 10: 1000, 11: 1 }))));
    assert.equal(heights(tiny, 'matches')[11], '6%');
  });

  it('a week before the count began is no data, and one that saw part of it counts', () => {
    // Counting since 4 December: weeks end on the 1st, the 8th and the 15th.
    const p = page(
      quiet((a) => {
        a.since = '2026-12-04T20:16:06.000Z';
        a.weeks.accounts = weeks({ 11: 3 });
      }),
    );
    assert.equal(kinds(p, 'accounts'), '..........0#');
    // When that date was not read, every number stands.
    const unknown = page(activityWith((a) => (a.since = null)));
    assert.equal(kinds(unknown, 'registrations'), '0000000#####');
  });

  it('a figure that was not read says so, with no bar', () => {
    const p = page(activityWith((a) => (a.weeks.matches = null)));
    assert.equal(text(card(p, 'matches').querySelector('.mc-use-now')), 'not read');
    assert.equal(bars(p, 'matches').length, 0);
    assert.equal(bars(p, 'exchanges').length, 12);
  });

  it('a pointer, or a tap, names the week and its number', () => {
    const p = page();
    const tip = () => text(card(p, 'registrations').querySelector('.mc-hist-tip'));
    const chart = card(p, 'registrations').querySelector('.mc-use-bars');
    chart.getBoundingClientRect = () => ({ left: 0, width: 120 });
    const say = (type, clientX, pointerType) => {
      const event = new p.window.Event(type);
      chart.dispatchEvent(Object.assign(event, { clientX, pointerType }));
    };
    assert.equal(tip(), 'in the last 7 days');
    say('pointermove', 85, 'mouse');
    assert.equal(tip(), '17 Nov to 24 Nov: 66');
    say('pointerleave', 0, 'mouse');
    assert.equal(tip(), 'in the last 7 days');
    say('pointerdown', 5, 'touch');
    say('pointerleave', 0, 'touch');
    assert.equal(tip(), '22 Sept to 29 Sept: 0');
    say('pointerdown', 500, 'touch');
    assert.equal(tip(), '8 Dec to 15 Dec: 34');
  });

  it('a week with no data says that, not 0', () => {
    const p = page(quiet((a) => (a.since = '2026-12-04T20:16:06.000Z')));
    const chart = card(p, 'events').querySelector('.mc-use-bars');
    chart.getBoundingClientRect = () => ({ left: 0, width: 120 });
    chart.dispatchEvent(Object.assign(new p.window.Event('pointerdown'), { clientX: 5 }));
    assert.match(text(card(p, 'events').querySelector('.mc-hist-tip')), /: no data$/u);
  });

  it('says each card in one sentence to a screen reader', () => {
    const label = (p, id) => card(p, id).querySelector('[role="img"]').getAttribute('aria-label');
    assert.equal(
      label(page(), 'accounts'),
      'New accounts, week by week, the oldest first: 0, 0, 0, 0, 0, 0, 0, 0, 31, 0, 0, 17',
    );
    const wiped = page(quiet((a) => (a.since = '2026-12-04T20:16:06.000Z')));
    assert.match(label(wiped, 'accounts'), /: 10 weeks with no data, 0, 0$/u);
  });
});

describe('the small figures', () => {
  it('announcements, what the AI costs him, and the totals', () => {
    assert.deepEqual(cells(page()), [
      ['Announcements not delivered', '12', 'Last 7 days · of 214 recipients'],
      ['AI, on your key', '4.20 €', 'Last 30 days · 61 calls, 2 failed · 0.30 € on other keys'],
      ['Organizations in all', '9', '14 Events · 31 Tournaments'],
      ['Accounts in all', '312', '1 240 Fighters known'],
    ]);
  });

  it('a figure that was not read is said in its place, never 0', () => {
    const p = page({ generatedAt: ACTIVITY.generatedAt });
    assert.deepEqual(
      cells(p).map((c) => c.slice(1)),
      Array(4).fill(['not read', 'not read']),
    );
    // One hole in a sentence is enough: half of it would mislead.
    const half = page(activityWith((a) => (a.ai.others.costEur = null)));
    assert.deepEqual(cells(half)[1].slice(1), ['4.20 €', 'not read']);
  });

  it('nothing on this page wears a colour of state, however bad', () => {
    const p = page(activityWith((a) => (a.announcements = { recipients: 10, undelivered: 10 })));
    assert.equal(p.document.querySelectorAll('#activity :is(.mc-ok, .mc-warn, .mc-bad)').length, 0);
    assert.equal(p.document.querySelectorAll('#activity [class*="mc-tone-"]').length, 0);
  });
});

describe('without figures', () => {
  const shown = (p) =>
    [...p.document.querySelectorAll('#activity [data-activity-when]')]
      .filter((el) => !el.hidden)
      .map(text);

  it('a run that could not read them, as before the redeploy, says so and draws nothing', () => {
    const p = page(null);
    assert.deepEqual(shown(p), [
      "Not read: the run could not read the use figures; the round's notes say why.",
    ]);
    assert.equal(p.$('#activity .mc-use').hidden, true);
    assert.deepEqual(p.errors, []);
  });

  it('a snapshot from before this page says the next run brings them', () => {
    const snapshot = snapshotOf(calm(), ALL_ON);
    delete snapshot.activity;
    const p = open('activity', { snapshot, cve: CVE });
    assert.deepEqual(shown(p), ['Not in this snapshot: the next run reads the use figures.']);
    assert.deepEqual(p.errors, []);
  });

  it('with figures, neither sentence shows', () => {
    const p = page();
    assert.deepEqual(shown(p), []);
    assert.equal(p.$('#activity .mc-use').hidden, false);
  });
});

describe('the rest of the dashboard', () => {
  it('low use changes no word and no colour of the Overview, and has no count in the menu', () => {
    const busy = page(ACTIVITY, 'overview');
    const none = page(quiet(), 'overview');
    assert.deepEqual(badge(none), badge(busy));
    assert.equal(none.$('#mc-nav a[href="#activity"] .mc-badge'), null);
    assert.equal(text(none.$('#mc-nav a[href="#activity"]')), 'Activity');
  });
});
