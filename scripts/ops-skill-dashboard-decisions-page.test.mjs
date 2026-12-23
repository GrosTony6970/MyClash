/**
 * The Decisions page and its count in the menu (ops dashboard spec, slice 7, rulings 1614-1620),
 * through the shared harness: who waits for the operator, and since when?
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DOMAIN } from '../.claude/skills/myclash-ops/outside-view.mjs';
import { ALL_ON, NO_CVE, badge, calm } from './lib/ops-dashboard-overview-fixture.mjs';
import { CVE, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';
import { WAITING, waitingAnswer } from './lib/ops-waiting-fixture.mjs';

const page = (answer = WAITING, hash = 'decisions', cve = CVE) => {
  const round = calm();
  if (answer) round['waiting.json'] = answer;
  return open(hash, { snapshot: snapshotOf(round, ALL_ON), cve });
};
const said = (p, name) => text(p.$(`#decisions [data-draw="${name}"]`));
const table = (p) => p.$('#mc-decisions-table');
const rows = (p) => [...table(p).tBodies[0].rows].map((tr) => [...tr.cells].map(text));
const pills = (p) =>
  [...table(p).querySelectorAll('.mc-pill')].map((el) => [text(el), el.className]);
const menu = (p) => {
  const el = p.$('#mc-nav a[href="#decisions"] .mc-badge');
  return [text(el), el.classList.contains('mc-act')];
};
const shown = (p) =>
  [...p.document.querySelectorAll('#decisions [data-decisions-when]')]
    .filter((el) => !el.hidden)
    .map((el) => el.dataset.decisionsWhen);

describe('the Decisions page', () => {
  it('the mockup’s morning: the longest wait first, orange from 3 days', () => {
    const p = page();
    assert.equal(said(p, 'decisions-lead'), '4 decisions wait, the oldest for 5 days.');
    assert.equal(said(p, 'decisions-late'), '2 of them have waited 3 days or more.');
    assert.deepEqual(rows(p), [
      ['Fighter profile claims', '2', '5 days', 'You', 'Profile claims'],
      ['FightBook safety reports', '1', '4 days', 'You, or the club’s admins', 'Safety reports'],
      ['New clubs', '1', 'less than a day', 'You', 'Review queue'],
    ]);
    assert.deepEqual(pills(p), [
      ['5 days', 'mc-pill mc-warn'],
      ['4 days', 'mc-pill mc-warn'],
    ]);
    const link = table(p).querySelector('a');
    assert.equal(link.href, `https://admin.${DOMAIN}/admin/global-persons/pending-claims`);
    assert.equal(said(p, 'decisions-findings'), 'Data findings to look at: 18');
    assert.equal(
      p.$('#decisions [data-draw="decisions-findings"] a').href,
      `https://admin.${DOMAIN}/admin/data-quality`,
    );
    assert.match(said(p, 'decisions-empty'), /^Nothing waits in: Deletion requests, Exchange /u);
    assert.equal(said(p, 'decisions-unread'), '');
    assert.equal(said(p, 'decisions-at'), 'Read 23 Dec, 06:05 (Paris).');
    assert.deepEqual(menu(p), ['4', true]);
    assert.deepEqual(shown(p), []);
    assert.deepEqual(p.errors, []);
  });

  it('one person, not late: no orange anywhere', () => {
    const p = page(waitingAnswer({ clubs: [1, 1] }));
    assert.equal(said(p, 'decisions-lead'), '1 decision waits, for 1 day.');
    assert.equal(said(p, 'decisions-late'), '');
    assert.deepEqual(rows(p), [['New clubs', '1', '1 day', 'You', 'Review queue']]);
    assert.deepEqual(pills(p), []);
    assert.deepEqual(menu(p), ['1', false]);
  });

  it('counts one late person in the singular', () => {
    const p = page(waitingAnswer({ clubs: [3, 4, 1] }));
    assert.equal(said(p, 'decisions-late'), '1 of them has waited 3 days or more.');
    // One alone: the first line says it already.
    assert.equal(said(page(waitingAnswer({ clubs: [1, 4, 1] })), 'decisions-late'), '');
  });

  it('a quiet morning is one sentence: no table, no count in the menu', () => {
    const p = page(waitingAnswer());
    assert.equal(said(p, 'decisions-lead'), 'Nothing waits for a decision.');
    assert.equal(table(p).closest('.mc-scroll').hidden, true);
    assert.equal(said(p, 'decisions-findings'), '');
    assert.deepEqual(menu(p), ['', false]);
  });

  it('findings change neither the number, nor the menu, nor a colour (ruling 1620)', () => {
    const p = page(waitingAnswer({ dataFindings: [18] }));
    assert.equal(said(p, 'decisions-lead'), 'Nothing waits for a decision.');
    assert.equal(said(p, 'decisions-findings'), 'Data findings to look at: 18');
    assert.deepEqual(menu(p), ['', false]);
    assert.equal(p.$('#decisions .mc-warn'), null);
  });

  it('findings that were not read are said on their own line, and make no number unsure', () => {
    const p = page(waitingAnswer({ dataFindings: null, clubs: [2, 1] }));
    assert.equal(said(p, 'decisions-findings'), 'Data findings: not read');
    assert.equal(said(p, 'decisions-unread'), '');
    assert.deepEqual(menu(p), ['2', false]);
    const quiet = page(waitingAnswer({ dataFindings: null }));
    assert.equal(said(quiet, 'decisions-lead'), 'Nothing waits for a decision.');
    assert.deepEqual(menu(quiet), ['', false]);
  });

  it('names a list that was not read, and never says that it is empty', () => {
    const p = page(waitingAnswer({ profileClaims: null, clubs: [1, 0] }));
    assert.equal(
      said(p, 'decisions-unread'),
      'Not read: Fighter profile claims. The number can be higher.',
    );
    assert.doesNotMatch(said(p, 'decisions-empty'), /profile claims/u);
    const none = page(waitingAnswer({ profileClaims: null }));
    assert.equal(said(none, 'decisions-lead'), 'Nothing waits in the lists that were read.');
    // Nothing read says "0 wait": the menu shows that the number is not known.
    assert.deepEqual(menu(none), ['?', false]);
  });

  it('says every day that a report about a super admin is not counted', () => {
    for (const answer of [WAITING, waitingAnswer()])
      assert.match(
        text(page(answer).$('#decisions')),
        /A safety report about a super admin is never counted here\./u,
      );
  });

  it('says "Not read" before the redeploy, and when the snapshot is older than the page', () => {
    const failed = page(null);
    assert.deepEqual(shown(failed), ['failed']);
    assert.equal(failed.$('#decisions .mc-decisions').hidden, true);
    assert.deepEqual(menu(failed), ['?', false]);

    const old = snapshotOf(calm(), ALL_ON);
    delete old.waiting;
    const missing = open('decisions', { snapshot: old, cve: CVE });
    assert.deepEqual(shown(missing), ['missing']);
    assert.deepEqual(menu(missing), ['', false]);
    assert.deepEqual([failed.errors, missing.errors], [[], []]);
  });

  it('keeps the Overview green, and its words about the server alone (ruling 1616)', () => {
    const quiet = page(waitingAnswer(), 'overview', NO_CVE);
    const late = page(waitingAnswer({ profileClaims: [9, 30, 9] }), 'overview', NO_CVE);
    assert.deepEqual(badge(late), badge(quiet));
    const overview = text(late.$('#overview'));
    assert.match(overview, /No problem with the server\./u);
    assert.doesNotMatch(overview, /Nothing waits for you|Problems waiting/u);
    assert.equal(text(late.$('#tile-problems .mc-big')), '0');
  });
});
