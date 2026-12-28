/**
 * RFC-4180 CSV of the scheduled workshops, mirroring the pool schedule's
 * Export CSV. Pure: times resolve to 24h `HH:MM` in the event timezone. The
 * page hands in the column titles, in the reader's language (O20).
 */
import { minutesIntoDayInZone, zonedDay } from '@myclash/time';
import { csvFile, type CsvFormat } from '@myclash/types';

export interface CsvWorkshop {
  title: string;
  category: string | null;
  level: string | null;
  capacity: number | null;
  instructorNames: string[];
  sessions: Array<{
    startsAt: string | null;
    endsAt: string | null;
    venueId: string | null;
    areaId: string | null;
    /** The names the session itself carries: no list of venues is needed, nor waited for. */
    venue: { name: string } | null;
    area: { name: string } | null;
    confirmedCount?: number;
    /** Its title is marked with the word handed in (ruling 526). */
    cancelled?: boolean;
  }>;
}

/** Day, Venue, Area, Start, End, Workshop, Instructor, Category, Level, Booked, Capacity. */
export type WorkshopCsvHeaders = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

/** The words for a venue or an area deleted since the session was placed in it, and the word that
 *  marks a cancelled session ("Cancelled"). */
export interface WorkshopCsvRemoved {
  venue: string;
  area: string;
  cancelled: string;
}

function hhmm(iso: string, tz: string): string {
  const min = minutesIntoDayInZone(iso, tz);
  if (min === null) return '';
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** One scheduled workshop's line, with the keys it sorts on. */
function rowOf(
  w: CsvWorkshop,
  s: CsvWorkshop['sessions'][number],
  tz: string,
  venue: string,
  area: string,
  cancelledWord: string,
) {
  const day = zonedDay(s.startsAt!, tz) ?? '';
  const start = hhmm(s.startsAt!, tz);
  const end = s.endsAt ? hhmm(s.endsAt, tz) : '';
  return {
    day,
    venue,
    start,
    cells: [
      day,
      venue,
      area,
      start,
      end,
      s.cancelled ? `${w.title} (${cancelledWord})` : w.title,
      w.instructorNames.join('; '),
      w.category ?? '',
      w.level ?? '',
      // Two plain numbers: "8/20" in one cell read as a date in French Excel.
      String(s.confirmedCount ?? 0),
      w.capacity != null ? String(w.capacity) : '',
    ],
  };
}

export function workshopScheduleToCsv(
  workshops: ReadonlyArray<CsvWorkshop>,
  tz: string,
  headers: WorkshopCsvHeaders,
  removed: WorkshopCsvRemoved,
  format: CsvFormat,
): string {
  // One row per session with a time: a Workshop may run several (ruling 515).
  const rows = workshops
    .flatMap((w) => w.sessions.map((s) => ({ w, s })))
    .filter((r) => r.s.startsAt)
    .map(({ w, s }) => {
      // A venue or an area deleted since is said in words, never by its id (ruled 2026-10-15).
      // A session with no venue keeps its row, its cell empty: first of its day.
      const venue = s.venueId ? (s.venue?.name ?? removed.venue) : '';
      const area = s.areaId ? (s.area?.name ?? removed.area) : '';
      return rowOf(w, s, tz, venue, area, removed.cancelled);
    })
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        a.venue.localeCompare(b.venue) ||
        a.start.localeCompare(b.start),
    );

  // Formula-safe through `csvFile`: workshop titles and instructor names are organiser input.
  return csvFile([headers, ...rows.map((r) => r.cells)], format);
}
