/**
 * The medals a Fighter's own HEMA Ratings page holds, as an offer. The page is invented and the
 * download is always a stub: no test asks hemaratings.com for anything.
 */
import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import {
  HEMA_RATINGS_ID_MISSING_CODE,
  HEMA_RATINGS_NO_PAGE_CODE,
  HEMA_RATINGS_OFF_CODE,
  HEMA_RATINGS_UNREADABLE_CODE,
} from '@myclash/types/medal-proposals';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { OperationalUnavailableException } from '../../common/operational-exception';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls, warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  bout,
  event,
  LONGSWORD,
  page,
  RESULTS_PAGE,
  section,
} from '../hema-ratings/hema-ratings-results.fixtures';
import { MedalProposalsService } from './medal-proposals.service';

const ANA = 'u-ana';
const NUMBER = '990001';
const WEAPONS = [
  { name: 'Longsword', hema_ratings_names: ['Longsword'] },
  { name: 'Sabre', hema_ratings_names: ['Sabre'] },
];

/** Ana's registration in a Tournament of a MyClash Event. */
const entry = (
  name: string,
  start_date: string | null,
  more: SupabaseRow = {},
  { of = 'gp-ana', status = 'completed' } = {},
) => ({
  'persons.global_person_id': of,
  tournaments: {
    status,
    events: { name, start_date, status: 'published', event_kind: 'standard', ...more },
  },
});

let download: Mock;
let warnings: () => string[];

beforeEach(() => {
  warnings = warningsOf(MedalProposalsService.name);
  download = vi.fn();
  vi.stubGlobal('fetch', download);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Case {
  html?: string;
  number?: string | null;
  switchOn?: boolean;
  entries?: SupabaseRow[];
}

function asking({ html = page(), number = NUMBER, switchOn = false, entries = [] }: Case = {}) {
  download.mockImplementation(async () => new Response(html));
  const db = mockSupabase({
    global_persons: {
      rows: [
        { id: 'gp-bo', claimed_by_user_id: 'u-bo', hema_ratings_id: '777' },
        { id: 'gp-ana', claimed_by_user_id: ANA, hema_ratings_id: number },
      ],
    },
    feature_flags: { rows: [{ key: 'disable_hema_sync', enabled: switchOn }] },
    weapon_catalog: { rows: WEAPONS },
    registrations: { rows: entries },
  });
  const service = new MedalProposalsService({ service: db.service } as never);
  return { db, ask: () => service.forUser(ANA) };
}

const proposalsOf = async (what: Case) => (await asking(what).ask()).proposals;

/** A page of one Longsword section; it announces the bouts it holds, plus `missing`. */
function longsword(events: string[], bouts: number, missing = 0) {
  return page(section(0, `Mixed Steel Longsword - ${bouts + missing} fights`, events));
}
/** One event where she won the gold medal match, and nothing else. */
const gold = (id: number, when: string, name: string, division = LONGSWORD) =>
  event(0, id, when, name, bout([division, 'Gold Medal Match', 'WIN']));

describe('whose page is read', () => {
  it('is the page of the number on the caller’s own profile', async () => {
    const { db, ask } = asking();
    await ask();
    expect(download).toHaveBeenCalledExactlyOnceWith(
      `https://hemaratings.com/fighters/details/${NUMBER}/`,
      expect.anything(),
    );
    expect(selectsFor(db.from, 'global_persons')).toEqual(['id, hema_ratings_id']);
    expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([['claimed_by_user_id', ANA]]);
    expect(db.writes).toEqual([]);
  });

  it.each([
    ['none', null],
    ['blank', '  '],
    ['no number', '12/../x'],
    ['digits and more', '12\n34'],
  ])('is refused, with nothing downloaded, when the number is %s', async (_what, number) => {
    const refusal = await asking({ number })
      .ask()
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toMatchObject({
      code: HEMA_RATINGS_ID_MISSING_CODE,
    });
    expect(download).not.toHaveBeenCalled();
  });

  it('is a 404 for an account with no Fighter profile', async () => {
    const { db } = asking();
    const service = new MedalProposalsService({ service: db.service } as never);
    await expect(service.forUser('u-nobody')).rejects.toBeInstanceOf(NotFoundException);
    expect(download).not.toHaveBeenCalled();
  });
});

describe('a page that cannot be read is no empty answer', () => {
  it('downloads nothing while a super admin has HEMA Ratings switched off', async () => {
    const refusal = await asking({ switchOn: true })
      .ask()
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(OperationalUnavailableException);
    // The code by which the filter knows an answer from a fault (ruling 340).
    expect((refusal as HttpException).getResponse()).toMatchObject({ code: HEMA_RATINGS_OFF_CODE });
    expect(download).not.toHaveBeenCalled();
  });

  it('answers a failed download with the marked 503, and logs why without the number', async () => {
    const { ask } = asking();
    download.mockImplementation(async () => new Response('down', { status: 500 }));
    const failure = await ask().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(OperationalUnavailableException);
    expect(warnings()).toEqual([
      'the download of a HEMA Ratings page failed: hemaratings.com returned HTTP 500',
    ]);
    expect(JSON.stringify(failure) + String(failure)).not.toContain(NUMBER);
    expect(problemOf(failure).code).not.toBe(HEMA_RATINGS_UNREADABLE_CODE);
  });

  it('answers a number HEMA Ratings does not know as the Fighter’s to correct, not as a fault', async () => {
    const { ask } = asking();
    download.mockImplementation(async () => new Response('not found', { status: 404 }));
    const refusal = await ask().catch((error: unknown) => error);
    const problem = problemOf(refusal);
    expect(problem).toMatchObject({ statusCode: 409, code: HEMA_RATINGS_NO_PAGE_CODE });
    expect(isReportedFault(problem)).toBe(false);
    expect(warnings()).toEqual([]);
    expect(JSON.stringify(refusal) + String(refusal)).not.toContain(NUMBER);
  });

  it.each([
    ['an empty body', ''],
    ['another site’s page', '<html><h1>Down for maintenance</h1></html>'],
    ['bouts on a page with neither title', RESULTS_PAGE.replaceAll(/<h3>.*?<\/h3>/g, '')],
    ['heading ids with another name', RESULTS_PAGE.replaceAll('id="heading_', 'id="title_')],
    ['events and no section', page(gold(1, 'May 2016', 'Coupe Fictive'))],
    [
      'no section title that can be read',
      page(section(0, 'Longsword: 1 bout', [gold(1, 'May 2016', 'Coupe Fictive')])),
    ],
    [
      '67 bouts announced and none read',
      longsword([event(0, 1, 'May 2016', 'Coupe Fictive', '')], 67),
    ],
  ])('refuses %s', async (_what, html) => {
    const refusal = await asking({ html })
      .ask()
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(OperationalUnavailableException);
    const problem = problemOf(refusal);
    expect(problem).toMatchObject({ statusCode: 503, code: HEMA_RATINGS_UNREADABLE_CODE });
    // A fault of ours to repair, unlike the refusal of the switch.
    expect(isReportedFault(problem)).toBe(true);
    expect(warnings()).toEqual([
      'a HEMA Ratings page is not one we can read: no medal was looked for',
    ]);
  });

  it('answers no proposal for a fighter whose page lists no result', async () => {
    await expect(asking({ html: page() }).ask()).resolves.toEqual({ proposals: [] });
    expect(warnings()).toEqual([]);
  });

  it.each([
    ['global_persons', 'the read of global_persons'],
    ['weapon_catalog', 'the read of weapon_catalog'],
    ['registrations', 'the read of registrations'],
  ])('a failed read of %s is a fault', async (table, what) => {
    quietFailedCalls();
    const { db, ask } = asking({ html: RESULTS_PAGE });
    const asked = failCall(db.from, { table, verb: 'select' });
    const failure = ask();
    await expect(failure).rejects.toThrow(lostOf(what));
    await expect(failure).rejects.not.toBeInstanceOf(HttpException);
    expect(asked()).toBe(true);
    expect(download).not.toHaveBeenCalled();
  });
});

describe('a proposal', () => {
  it('says what was read, and names no opponent', async () => {
    const html = longsword([gold(7, 'October 2025', 'Open de Test')], 1);
    const answer = await asking({ html }).ask();
    expect(answer).toEqual({
      proposals: [
        {
          key: `7|${LONGSWORD}`,
          competition: 'Open de Test',
          year: 2025,
          rank: 1,
          weapon: 'Longsword',
          division: LONGSWORD,
          stage: 'Gold Medal Match',
          outcome: 'WIN',
          sure: true,
          mayCountFromMyClash: false,
        },
      ],
    });
    expect(warnings()).toEqual([]);
    expect(JSON.stringify(await proposalsOf({ html: RESULTS_PAGE }))).not.toMatch(/zzyzx/i);
  });

  it('has no weapon when none is linked to the Division', async () => {
    const html = longsword([gold(1, 'May 2016', 'Coupe Fictive', 'Mixed Steel Messer')], 1);
    expect(await proposalsOf({ html })).toMatchObject([
      { weapon: null, division: 'Mixed Steel Messer' },
    ]);
  });

  it('is left out before 2000, which no medal can hold', async () => {
    const html = longsword([gold(1, 'May 1999', 'Old'), gold(2, 'May 2000', 'Less old')], 2);
    expect((await proposalsOf({ html })).map((one) => one.year)).toEqual([2000]);
  });

  it('is left out after this year, which no medal can hold either', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-06-01T12:00:00Z') });
    const html = longsword([gold(1, 'May 2025', 'Now'), gold(2, 'May 2026', 'Later')], 2);
    expect((await proposalsOf({ html })).map((one) => one.year)).toEqual([2025]);
  });

  it('has a name of at most 200 characters', async () => {
    const html = longsword([gold(1, 'May 2016', 'N'.repeat(230))], 1);
    expect((await proposalsOf({ html }))[0]?.competition).toBe('N'.repeat(200));
  });

  it('is never cut in the middle of a character', async () => {
    const html = longsword([gold(1, 'May 2016', `${'N'.repeat(199)}🏅 Cup`)], 1);
    expect((await proposalsOf({ html }))[0]?.competition).toBe('N'.repeat(199));
  });

  it('comes newest year first, then by the event’s name', async () => {
    const html = longsword(
      [
        gold(1, 'May 2016', 'Zone Cup'),
        gold(2, 'October 2025', 'Zone Cup'),
        gold(3, 'January 2025', 'Épreuve'),
        gold(4, 'March 2025', 'Fictive'),
      ],
      4,
    );
    expect((await proposalsOf({ html })).map((one) => [one.year, one.competition])).toEqual([
      [2025, 'Épreuve'],
      [2025, 'Fictive'],
      [2025, 'Zone Cup'],
      [2016, 'Zone Cup'],
    ]);
  });
});

describe('a page with a bout missing', () => {
  const pools = Array.from({ length: 65 }, () => bout([LONGSWORD, 'Pools', 'WIN'])).join('\n');
  const many = [gold(1, 'May 2016', 'Coupe Fictive'), event(0, 2, 'May 2017', 'Autre', pools)];

  it('gives nothing sure, and logs both numbers once', async () => {
    expect(await proposalsOf({ html: longsword(many, 66, 1) })).toMatchObject([
      { rank: 1, sure: false },
    ]);
    expect(warnings()).toEqual([expect.stringContaining('67 announced, 66 read')]);
    expect(warnings()[0]).not.toMatch(/fictive|autre|longsword|990001/i);
  });

  it('gives nothing sure in its other sections either, even when another reads one too many', async () => {
    const sabre = (id: number) => gold(id, 'May 2018', `Sabre ${id}`, 'Mixed Steel Sabre');
    const html = page(
      section(0, 'Mixed Steel Longsword - 2 fights', [gold(1, 'May 2016', 'Coupe Fictive')]),
      section(1, 'Mixed Steel Sabre - 1 fight', [sabre(2), sabre(3)]),
    );
    expect((await proposalsOf({ html })).map((one) => one.sure)).toEqual([false, false, false]);
    expect(warnings()).toEqual([
      expect.stringMatching(/2 announced, 1 read; 1 announced, 2 read$/),
    ]);
  });

  it('gives nothing sure when one section title says no number, even beside whole ones', async () => {
    const html = page(
      section(0, 'Mixed Steel Longsword - 1 fight', [gold(1, 'May 2016', 'Coupe Fictive')]),
      section(1, 'Sabre: 1 bout', [gold(2, 'May 2018', 'Autre', 'Mixed Steel Sabre')]),
    );
    expect((await proposalsOf({ html })).map((one) => one.sure)).toEqual([false, false]);
    expect(warnings()).toEqual([expect.stringMatching(/: no number announced, 1 read$/)]);
  });

  it('keeps what is sure when it only holds more than it announces', async () => {
    expect(await proposalsOf({ html: longsword(many, 66, -1) })).toMatchObject([{ sure: true }]);
    expect(warnings()).toEqual([expect.stringContaining('65 announced, 66 read')]);
  });
});

describe('a medal that may count from MyClash already', () => {
  const counts = async (onPage: string, own: SupabaseRow) =>
    (
      await proposalsOf({
        html: longsword([gold(1, 'October 2025', onPage)], 1),
        entries: [own],
      })
    )[0]?.mayCountFromMyClash;

  it.each([
    ['the case', 'Open de test', 'Open de Test'],
    ['the accents', 'Trophee Invente', 'Trophée Inventé'],
    ['the punctuation', 'Coupe d&#39;Essai - Paris', 'Coupe d’Essai (Paris)'],
    ['the same year in both names', 'Open de Test 2025', 'Open de test 2025'],
    ['the year in the page’s name', 'Open de Test 2025', 'Open de Test'],
    ['the year in the MyClash name', 'Open de Test', 'Open de Test 2025'],
  ])('is found through %s', async (_what, onPage, own) => {
    expect(await counts(onPage, entry(own, '2025-10-04'))).toBe(true);
  });

  it.each([
    ['another year', entry('Open de Test', '2024-10-05')],
    ['another name', entry('Open de Testville', '2025-10-04')],
    ['an Event with no date', entry('Open de Test', null)],
    ['a test Event', entry('Open de Test', '2025-10-04', { event_kind: 'test' })],
    ['a club Event', entry('Open de Test', '2025-10-04', { event_kind: 'club' })],
    ['a draft Event', entry('Open de Test', '2025-10-04', { status: 'draft' })],
    ['somebody else’s entry', entry('Open de Test', '2025-10-04', {}, { of: 'gp-bo' })],
    [
      'a draft Tournament of a published Event',
      entry('Open de Test', '2025-10-04', {}, { status: 'draft' }),
    ],
  ])('is not found through %s', async (_what, own) => {
    expect(await counts('Open de Test', own)).toBe(false);
  });

  it('reads the columns both filters need, for this Fighter alone', async () => {
    const { db, ask } = asking();
    await ask();
    expect(selectsFor(db.from, 'registrations')).toEqual([
      'persons!inner(global_person_id), tournaments(status, events(name, start_date, status, event_kind))',
    ]);
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual([
      ['persons.global_person_id', 'gp-ana'],
    ]);
  });
});
