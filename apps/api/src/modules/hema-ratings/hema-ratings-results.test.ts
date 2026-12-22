import { describe, expect, it } from 'vitest';
import { parseHemaRatingsResults, resultsOnPage } from './hema-ratings-results';
import {
  bout,
  HEAD,
  LONGSWORD,
  page,
  pageWithRows,
  RESULTS_PAGE,
  section,
} from './hema-ratings-results.fixtures';

const TEST_OPEN = { eventId: '900001', eventName: 'Open de Test - 2e édition', year: 2025 };

describe('parseHemaRatingsResults', () => {
  const result = parseHemaRatingsResults(RESULTS_PAGE);

  it('gives one entry for each event and Division, in the order of the page', () => {
    expect(result.entries).toEqual([
      {
        ...TEST_OPEN,
        division: 'Mixed Steel Longsword',
        fights: [
          { stage: 'Gold Medal Match', outcome: 'LOSS' },
          { stage: 'Pools', outcome: 'WIN' },
          // "DOUBLE LOSS" on the page: nobody won it.
          { stage: 'Pools', outcome: 'DRAW' },
        ],
      },
      {
        ...TEST_OPEN,
        division: "Women's Steel Longsword (Open)",
        fights: [{ stage: 'Final', outcome: 'WIN' }],
      },
      {
        eventId: '900002',
        eventName: "L'Épée & Co",
        year: 2023,
        division: 'Mixed Steel Longsword',
        fights: [
          { stage: '', outcome: 'DRAW' },
          { stage: 'Semi &amp; final', outcome: 'WIN' },
        ],
      },
      {
        ...TEST_OPEN,
        division: 'Mixed Steel Sabre',
        fights: [{ stage: '1/2', outcome: 'LOSS' }],
      },
      {
        eventId: '900003',
        eventName: 'Coupe Fictive',
        year: 2016,
        division: 'Mixed Steel Sabre',
        fights: [{ stage: 'Third place', outcome: 'WIN' }],
      },
      // The non-rated table gives no event number: the event's text stands for it.
      {
        eventId: 'Coupe Fictive (2e) (May 2016)',
        eventName: 'Coupe Fictive (2e)',
        year: 2016,
        division: 'Mixed Steel Messer',
        fights: [
          { stage: 'Final', outcome: 'WIN' },
          { stage: 'Pool 1', outcome: 'LOSS' },
        ],
      },
      {
        eventId: 'Trophée Inventé (June 2018)',
        eventName: 'Trophée Inventé',
        year: 2018,
        division: 'Mixed Steel Messer',
        fights: [{ stage: 'Final', outcome: 'LOSS' }],
      },
    ]);
  });

  it('counts the bouts of each section beside the number its title announces', () => {
    expect(result.counts).toEqual([
      { title: "Mixed & Men's Steel Longsword", announced: 7, parsed: 6 },
      { title: "Mixed & Men's Steel Sabre", announced: 2, parsed: 2 },
      { title: 'Non-rated results', announced: 3, parsed: 3 },
    ]);
  });

  it('says when a section title announces no number', () => {
    expect(parseHemaRatingsResults(page(section(0, 'Longsword: 3 bouts', []))).counts).toEqual([
      { title: 'Longsword: 3 bouts', announced: null, parsed: 0 },
    ]);
  });

  it('keeps the name of no opponent', () => {
    expect(RESULTS_PAGE).toContain('Zzyzx');
    expect(JSON.stringify(result)).not.toContain('Zzyzx');
  });

  it('reads the columns by their titles, so a moved one never puts an opponent in a stage', () => {
    const head = '<th>Opponent</th><th>Outcome</th><th>Division</th><th>Stage</th>';
    const row =
      '<tr><td>Zzyzx Opponent</td><td>WIN</td><td>Mixed Steel Longsword</td><td>Final</td></tr>';
    const { entries } = parseHemaRatingsResults(pageWithRows(row, head));
    expect(entries.map((entry) => [entry.division, entry.fights])).toEqual([
      ['Mixed Steel Longsword', [{ stage: 'Final', outcome: 'WIN' }]],
    ]);
  });

  it.each([
    [
      'a column title it does not find',
      bout([LONGSWORD, 'Final', 'WIN']),
      HEAD.replace('Stage', 'Round'),
    ],
    [
      'a table with a row a cell too short',
      bout([LONGSWORD, 'Final', 'WIN']) +
        '<tr><td>Zzyzx Opponent</td><td>Final</td><td>WIN</td></tr>',
      HEAD,
    ],
  ])('gives no entry for %s, and counts no bout of it', (_what, rows, head) => {
    expect(parseHemaRatingsResults(pageWithRows(rows, head))).toEqual({
      entries: [],
      counts: [{ title: 'Mixed Steel Longsword', announced: 2, parsed: 0 }],
    });
  });

  it('keeps a bout with an outcome it does not know as won by nobody, and does not count it', () => {
    const rows = bout([LONGSWORD, 'Final', 'WIN']) + bout([LONGSWORD, 'Final', 'WALKOVER']);
    const { entries, counts } = parseHemaRatingsResults(pageWithRows(rows));
    expect(entries[0]?.fights).toEqual([
      { stage: 'Final', outcome: 'WIN' },
      { stage: 'Final', outcome: 'DRAW' },
    ]);
    expect(counts[0]).toMatchObject({ announced: 2, parsed: 1 });
  });

  it('keeps the words of a stage written between escaped brackets', () => {
    const { entries } = parseHemaRatingsResults(
      pageWithRows(bout([LONGSWORD, '<b>Final</b> &lt;1/4&gt;', 'WIN'])),
    );
    expect(entries[0]?.fights).toEqual([{ stage: 'Final <1/4>', outcome: 'WIN' }]);
  });

  it('does not count a bout whose stage is too long to read, but does count an empty stage', () => {
    const rows = bout([LONGSWORD, 'x'.repeat(5000), 'WIN']) + bout([LONGSWORD, '', 'WIN']);
    const { entries, counts } = parseHemaRatingsResults(pageWithRows(rows));
    expect(entries[0]?.fights).toEqual([
      { stage: '', outcome: 'WIN' },
      { stage: '', outcome: 'WIN' },
    ]);
    expect(counts[0]).toMatchObject({ announced: 2, parsed: 1 });
  });

  it('answers nothing for a page with no results', () => {
    expect(parseHemaRatingsResults('<html><h2>Invented Fencer</h2></html>')).toEqual({
      entries: [],
      counts: [],
    });
  });

  it.each([
    ['rows never closed', pageWithRows('<tr><td>'.repeat(250_000))],
    ['a stage of open brackets', pageWithRows(bout([LONGSWORD, '<'.repeat(200_000), 'WIN']))],
    ['titles never closed', 'id="heading_unrated"<span class="event-title">'.repeat(45_000)],
    ['headings never closed', '<h3 '.repeat(40_000)],
    ['a heading of spaces', `<h3>${' '.repeat(2_000_000)}`],
  ])('reads a long broken page at once: %s', (_what, html) => {
    const start = performance.now();
    parseHemaRatingsResults(html);
    resultsOnPage(html);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('resultsOnPage', () => {
  it.each([
    ['a fighter with bouts', RESULTS_PAGE, 'listed'],
    ['a fighter with no bout', page(), 'none'],
    ['a results heading with nothing under it', '<h3>Match results</h3>', 'listed'],
    ['a heading written another way', '<h2 class="x">\n Match  results </h2>', 'listed'],
    [
      'bouts under a heading with another name',
      RESULTS_PAGE.replace('<h3>Match results</h3>', '<h3>Bouts</h3>'),
      'listed',
    ],
    ['an empty body', '', 'not a fighter page'],
    ['another site', '<h1>Down for maintenance</h1><a href="/">Ratings</a>', 'not a fighter page'],
  ])('reads %s', (_what, html, answer) => {
    expect(resultsOnPage(html)).toBe(answer);
  });
});
