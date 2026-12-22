import { decodeHtml } from './hema-ratings-html';

/** The bouts of one fighter in one Division at one event. */
export interface ResultEntry {
  /**
   * HEMA Ratings' number of the event. The non-rated table gives none: the event's text as written
   * ("Coupe Fictive (May 2016)") then stands for it, so two events never share an id.
   */
  eventId: string;
  eventName: string;
  year: number;
  /** As written: "Mixed Steel Longsword". */
  division: string;
  /** `DRAW` is a bout nobody won: the page's "DOUBLE LOSS" and an outcome not known read so too. */
  fights: Array<{ stage: string; outcome: 'WIN' | 'LOSS' | 'DRAW' }>;
}

/** A section's title says how many bouts it holds; `parsed` is how many were read. */
export interface SectionCount {
  title: string;
  /** Null when the title gives no number we can read: a bout may then be missing unseen. */
  announced: number | null;
  parsed: number;
}

/*
 * What two real pages show (read 2026-12-22):
 * - A weapon section is a heading `heading_division_<n>`; its title ends with "- 67 fights". Its
 *   events follow, each a heading `heading_tournament_<n>_<event number>` ("October 2025 - <name>")
 *   and one table. The last section, `heading_unrated`, is one table with the event in a column:
 *   "<name> (May 2016)".
 * - The titles and the rows agree once two things are known. A bout can end in "DOUBLE LOSS", beside
 *   WIN, LOSS and DRAW. And some pages open with tables of selected bouts (`heading_patreon_…`),
 *   copies of bouts listed below: they come before the first section, and are not read.
 * - Accents are numeric entities (`&#233;`), and a table can have one more column, with no title.
 */
const HEADING = /id="heading_(?:division_\d+|unrated|tournament_\d+_(\d+))"/g;
const TITLE = '<span class="event-title">';
const SECTION_TITLE = /^(.*) - (\d+) fights?$/;
const EVENT_TITLE = /^\p{L}+ (\d{4}) - (.+)$/u;
const EVENT_CELL = /^(.+) \(\p{L}+ (\d{4})\)$/u;
const OUTCOMES = new Map<string, 'WIN' | 'LOSS' | 'DRAW'>([
  ['WIN', 'WIN'],
  ['LOSS', 'LOSS'],
  ['DRAW', 'DRAW'],
  ['DOUBLE LOSS', 'DRAW'],
]);

/**
 * The two titles of a fighter's page. The lengths are bounded, so a broken page is still read at
 * once. The site's menu has a "Ratings" too, which is no heading.
 */
const PAGE_TITLE = /<h[1-6][^<>]{0,200}>\s{0,50}(ratings|match\s{1,9}results)\s{0,50}<\/h[1-6]>/gi;

/** Far above any title or cell. A longer one is a broken page, and is not read. */
const MAX_TEXT_HTML = 2000;

/**
 * The text of a title or a cell, or null when it is too long. The tags go first and the entities are
 * decoded after, so an organiser's own "Final &lt;1/4&gt;" keeps its words.
 */
function textOf(html: string): string | null {
  if (html.length > MAX_TEXT_HTML) return null;
  return decodeHtml(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

type EventOfPage = Pick<ResultEntry, 'eventId' | 'eventName' | 'year'>;
/** A null is a cell too long to read, or a column the table does not have. */
type BoutRow = Record<'event' | 'division' | 'stage' | 'outcome', string | null>;

/** Where the content of each `<tag>` starts and ends. Stops at the first one never closed. */
function* contentsOf(html: string, tag: string): Generator<[start: number, end: number]> {
  let open = html.indexOf(`<${tag}`);
  while (open >= 0) {
    const start = html.indexOf('>', open) + 1;
    const end = start > 0 ? html.indexOf(`</${tag}>`, start) : -1;
    if (end < 0) return;
    yield [start, end];
    open = html.indexOf(`<${tag}`, end);
  }
}

/**
 * The bouts of the first table, its columns found by their titles. The Opponent cell is stepped over:
 * its text is never taken out of the page. A table with a row that does not fit its titles gives
 * nothing, because the bout that row hides may change the medal.
 */
function readBouts(html: string): BoutRow[] {
  const [table] = contentsOf(html, 'table');
  if (!table) return [];
  const body = html.slice(...table);
  const [titles, ...rows] = [...contentsOf(body, 'tr')].map((row) => body.slice(...row));
  if (!titles) return [];
  const columns = [...contentsOf(titles, 'th')].map((cell) => textOf(titles.slice(...cell)));
  const event = columns.indexOf('Event');
  const division = columns.indexOf('Division');
  const stage = columns.indexOf('Stage');
  const outcome = columns.indexOf('Outcome');
  if (division < 0 || stage < 0 || outcome < 0) return [];

  const bouts: BoutRow[] = [];
  for (const row of rows) {
    const cells = [...contentsOf(row, 'td')];
    if (cells.length !== columns.length) return [];
    const text = (column: number) => {
      const cell = cells[column];
      return cell ? textOf(row.slice(...cell)) : null;
    };
    bouts.push({
      event: text(event),
      division: text(division),
      stage: text(stage),
      outcome: text(outcome),
    });
  }
  return bouts;
}

function titleOf(html: string): string {
  const open = html.indexOf(TITLE);
  const end = html.indexOf('</span>', open);
  return (open >= 0 && end >= 0 && textOf(html.slice(open + TITLE.length, end))) || '';
}

function eventOfTitle(eventId: string, title: string): EventOfPage | null {
  const [, year, eventName] = EVENT_TITLE.exec(title) ?? [];
  return year && eventName ? { eventId, eventName, year: Number(year) } : null;
}

function eventOfCell(cell: string | null): EventOfPage | null {
  const text = cell ?? '';
  const [, eventName, year] = EVENT_CELL.exec(text) ?? [];
  return year && eventName ? { eventId: text, eventName, year: Number(year) } : null;
}

/** Adds the bouts to their entries, and answers how many of them were read in full. */
function addBouts(
  entries: Map<string, ResultEntry>,
  bouts: BoutRow[],
  eventOf: (bout: BoutRow) => EventOfPage | null,
): number {
  let parsed = 0;
  for (const bout of bouts) {
    const event = eventOf(bout);
    if (!event || !bout.division) continue;
    const key = `${event.eventId}|${bout.division}`;
    const entry = entries.get(key) ?? { ...event, division: bout.division, fights: [] };
    const outcome = OUTCOMES.get(bout.outcome ?? '');
    entry.fights.push({ stage: bout.stage ?? '', outcome: outcome ?? 'DRAW' });
    entries.set(key, entry);
    if (outcome && bout.stage !== null) parsed += 1;
  }
  return parsed;
}

/**
 * What the page says of its fighter's results, before any is read. `none` is a fighter's page that
 * lists none. `listed` also covers the bouts found under a title we do not know: they are there.
 */
export function resultsOnPage(html: string): 'listed' | 'none' | 'not a fighter page' {
  const titles = [...html.matchAll(PAGE_TITLE)].map(([, title = '']) => title.toLowerCase());
  if (titles.length === 0) return 'not a fighter page';
  const listed = titles.some((title) => title !== 'ratings') || html.search(HEADING) >= 0;
  return listed ? 'listed' : 'none';
}

/**
 * The bouts of a fighter's page, one entry for each event and Division. `counts` holds one line for
 * each section: when `announced` and `parsed` differ, the page has a shape this reader does not know.
 */
export function parseHemaRatingsResults(html: string): {
  entries: ResultEntry[];
  counts: SectionCount[];
} {
  const entries = new Map<string, ResultEntry>();
  const counts: SectionCount[] = [];
  const headings = [...html.matchAll(HEADING)];

  headings.forEach((heading, index) => {
    const part = html.slice(heading.index, headings[index + 1]?.index);
    const title = titleOf(part);
    const eventId = heading[1];
    if (!eventId) {
      const [, name = title, announced] = SECTION_TITLE.exec(title) ?? [];
      counts.push({ title: name, announced: announced ? Number(announced) : null, parsed: 0 });
    }
    const parsed = addBouts(entries, readBouts(part), (bout) =>
      eventId ? eventOfTitle(eventId, title) : eventOfCell(bout.event),
    );
    const section = counts.at(-1);
    if (section) section.parsed += parsed;
  });

  return { entries: [...entries.values()], counts };
}
