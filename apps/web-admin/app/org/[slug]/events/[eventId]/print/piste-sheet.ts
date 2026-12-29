/**
 * The piste day-sheet: everything happening on one lice, in order.
 *
 * This is what gets taped to the piste table. It is derived from the same bouts
 * the pool and bracket sheets use rather than from the schedule endpoint — one
 * source means the three sheets in a pack can never disagree about who is
 * fighting where, which is the failure that actually costs an event time.
 *
 * Bouts with no lice assigned are grouped under their own heading rather than
 * dropped: "not yet placed" is information the organiser needs on paper too.
 */
import { escapeHtml } from '@myclash/types';
import { formatInZone } from '@myclash/time';
import { cornerSwatch, sheetHead } from './print-shell';
import type { PrintLabels, PrintMatch, PrintPiste, PrintTournamentMeta } from './print-types';

/** A piste as the list of the Event's pistes gives it. */
export interface PisteRow {
  id: string;
  name: string;
  venues?: { name?: string | null } | null;
}

/** The name of each piste, with its venue where two pistes share a name: each is a sheet of its own. */
export function pisteNames(rows: readonly PisteRow[]): Map<string, string> {
  const shared = (name: string) => rows.filter((row) => row.name === name).length > 1;
  return new Map(
    rows.map((row) => {
      const venue = row.venues?.name;
      return [row.id, venue && shared(row.name) ? `${row.name} (${venue})` : row.name];
    }),
  );
}

/**
 * Regroup bouts by piste, IN CLOCK ORDER.
 *
 * It used to keep the order it was given — pools first, then bracket rounds —
 * on the reasoning that this is the order they are fought. That is only true of
 * a day nobody has scheduled. Once the bouts have times, the order they will be
 * fought is the times, and a sheet taped to a piste table listing them by
 * generation order is actively misleading: the person reading it is looking for
 * what happens next.
 *
 * Bouts with no time go LAST, in the order they arrived. They are not "at 00:00"
 * — they are not placed yet, and sorting them to the top would put the least
 * certain rows where the eye goes first.
 *
 * Only the piste sheet is regrouped this way. The pool, bracket and scoresheet
 * sections keep the order they have, because a pool sheet is a round-robin grid
 * and a bracket is a tree — neither reads by the clock.
 */
export function groupByPiste(
  matches: readonly PrintMatch[],
  unassignedLabel: string,
  order: readonly string[] = [],
): PrintPiste[] {
  const byPiste = new Map<string, PrintMatch[]>();
  for (const match of matches) {
    const key = match.liceName ?? unassignedLabel;
    const bucket = byPiste.get(key);
    if (bucket) bucket.push(match);
    else byPiste.set(key, [match]);
  }
  // The Event's order of pistes, and the bouts on none at the end.
  const place = (name: string) => {
    if (name === unassignedLabel) return Infinity;
    const at = order.indexOf(name);
    return at < 0 ? order.length : at;
  };
  return [...byPiste.entries()]
    .sort(([a], [b]) => (place(a) === place(b) ? 0 : place(a) - place(b)))
    .map(([liceName, pisteMatches]) => ({
      liceName,
      matches: [...pisteMatches].sort(byClockThenGiven),
    }));
}

/**
 * Earliest first; unscheduled last; otherwise the order given.
 *
 * ISO instants compare correctly as strings only when they share an offset, so
 * this compares parsed milliseconds. `Array.prototype.sort` is stable, which is
 * what preserves generation order inside a shared minute and across the whole
 * unscheduled tail.
 */
function byClockThenGiven(a: PrintMatch, b: PrintMatch): number {
  if (!a.scheduledAt && !b.scheduledAt) return 0;
  if (!a.scheduledAt) return 1;
  if (!b.scheduledAt) return -1;
  return Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt);
}

/** `HH:MM` on the EVENT's clock, or an em dash for a bout with no time yet. */
function clockCell(scheduledAt: string | null, timeZone: string): string {
  if (!scheduledAt) return '—';
  return formatInZone(scheduledAt, timeZone, { hour: '2-digit', minute: '2-digit' });
}

/** The day of a bout on the EVENT's clock, in words; null for a bout with no time. */
function dayOf(match: PrintMatch, meta: PrintTournamentMeta): string | null {
  if (!match.scheduledAt) return null;
  const words = { weekday: 'long', day: 'numeric', month: 'long' } as const;
  return formatInZone(match.scheduledAt, meta.timeZone, words, meta.bcp47);
}

/**
 * A line with the day above its first bout, on a piste used on several days: "09:00" twice is not an
 * order. The bouts with no time come last, under a line of their own, or they read as the last day's.
 */
function dayLine(
  matches: readonly PrintMatch[],
  index: number,
  meta: PrintTournamentMeta,
  labels: PrintLabels,
  columns: number,
): string {
  const day = dayOf(matches[index]!, meta) ?? labels.noTime;
  const several = new Set(matches.map((m) => dayOf(m, meta)).filter(Boolean)).size > 1;
  if (!several) return '';
  const before = index > 0 ? (dayOf(matches[index - 1]!, meta) ?? labels.noTime) : null;
  return day === before ? '' : `<tr><th colspan="${columns}">${escapeHtml(day)}</th></tr>`;
}

/** `tournamentOf`: the bouts are of several Tournaments, so each row names its own and has its colours. */
export function pisteSheetHtml(
  piste: PrintPiste,
  meta: PrintTournamentMeta,
  labels: PrintLabels,
  tournamentOf?: ReadonlyMap<PrintMatch, PrintTournamentMeta>,
): string {
  const rows = piste.matches
    .map((match, index) => {
      const own = tournamentOf?.get(match) ?? meta;
      return (
        dayLine(piste.matches, index, meta, labels, tournamentOf ? 7 : 6) +
        `<tr><td>${escapeHtml(clockCell(match.scheduledAt, meta.timeZone))}</td>` +
        (tournamentOf ? `<td>${escapeHtml(own.tournamentName)}</td>` : '') +
        `<td>${escapeHtml(match.roundCode)}</td>` +
        `<td>${cornerSwatch(own.sideColors.red)}${escapeHtml(match.redName)}</td>` +
        `<td>${cornerSwatch(own.sideColors.blue)}${escapeHtml(match.blueName)}</td>` +
        `<td>${escapeHtml(match.referees.length > 0 ? match.referees.join(', ') : labels.unassigned)}</td>` +
        `<td class="box narrow"></td></tr>`
      );
    })
    .join('');

  return (
    `<section class="sheet">` +
    sheetHead(`${labels.pisteSheet} — ${piste.liceName}`, meta, labels) +
    `<table><thead><tr>` +
    `<th class="narrow">${escapeHtml(labels.time)}</th>` +
    (tournamentOf ? `<th>${escapeHtml(labels.tournament)}</th>` : '') +
    `<th>${escapeHtml(labels.round)}</th>` +
    `<th>${escapeHtml(labels.red)}</th>` +
    `<th>${escapeHtml(labels.blue)}</th>` +
    `<th>${escapeHtml(labels.referee)}</th>` +
    `<th class="narrow">${escapeHtml(labels.score)}</th>` +
    `</tr></thead><tbody>${rows}</tbody></table>` +
    `</section>`
  );
}

/**
 * One sheet per piste for the whole Event: the bouts of every pack in clock order, so the table of a
 * piste that three Tournaments share has one list (ruling 1884).
 */
export function joinedPisteSheets(
  packs: readonly {
    meta: PrintTournamentMeta;
    labels: PrintLabels;
    allMatches: readonly PrintMatch[];
    pisteOrder?: readonly string[];
  }[],
): string[] {
  const [first] = packs;
  if (!first) return [];
  const tournamentOf = new Map(
    packs.flatMap(({ meta, allMatches }) => allMatches.map((match) => [match, meta] as const)),
  );
  return groupByPiste([...tournamentOf.keys()], first.labels.unassigned, first.pisteOrder).map(
    (piste) => {
      const names = new Set(piste.matches.map((match) => tournamentOf.get(match)!.tournamentName));
      const meta = { ...first.meta, tournamentName: [...names].join(', '), rulesetLabel: '' };
      return pisteSheetHtml(piste, meta, first.labels, tournamentOf);
    },
  );
}
