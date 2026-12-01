/**
 * Pure conflict detection for the schedule grid: the side-key check. Two bouts
 * of one side — a Fighter's Registration, or a team — that run at once. The
 * entry check (`sideClashes`, `person-clashes.ts`) runs it and adds the same
 * side's blocks at once (ruling 1144); the person check adds one person on two
 * sides. Neither this nor the entry check reads the person list, so they still
 * run while that list is out or refused. The grid renders all in one banner.
 *
 * Times are resolved in the EVENT's timezone, matching the axis geometry in
 * `@myclash/schedule-core`. The banner used to build its `time` with
 * `Date#getHours`, which is the viewer's zone: detection was still correct
 * (the overlap test is epoch arithmetic) but a Paris double-booking at 09:00
 * read as "at 03:00" to an organiser on a US laptop.
 */
import { minutesIntoDayInZone } from '@myclash/time';

export interface ScheduleMatchForConflict {
  id: string;
  matchNumberLabel: string;
  /** Canonical code (`LSW-P1-M1`). What every card on the board prints. */
  roundCode?: string;
  status: string;
  liceId: string | null;
  scheduledAt: string | null;
  durationMinutes: number;
  /** Each side's key: a Registration, or a team in a team Tournament; null when not known yet. */
  redSideId: string | null;
  blueSideId: string | null;
  redFighterName: string | null;
  blueFighterName: string | null;
}

export interface Conflict {
  /** The card label, or a block's name — see `conflictLabel` and `person-clashes.ts`. */
  matchA: string;
  matchB: string;
  /**
   * The bouts the line is about: the two bouts, or the person's own bouts in both
   * blocks. The banner names bouts by label, but labels are not unique across
   * tournaments, so the grid's tint needs ids to point at the right cards.
   */
  matchIds: string[];
  personName: string;
  /** `HH:MM` on the Event's clock: when the two begin to overlap. */
  time: string;
}

/**
 * How a bout is named to the operator: the code its card shows.
 *
 * Every card on the board prints `roundCode || matchNumberLabel` —
 * `DetailedMatchCards` and `MatchChip` both do. The banner printed
 * `matchNumberLabel` alone, which for a bracket bout is a bare sequence number
 * ("2"), so the banner and the card called the same fight different things.
 * Worse, that number is not unique across tournaments: two tournaments can each
 * hold a match "2", and a cross-tournament line read "2 and 2".
 */
export function conflictLabel(
  m: Pick<ScheduleMatchForConflict, 'roundCode' | 'matchNumberLabel'>,
): string {
  return m.roundCode || m.matchNumberLabel;
}

/**
 * `HH:MM` on the event's wall clock, locale-free (identical in every locale).
 *
 * Exported because the referee banner needs the same clock. Two copies would be
 * two chances to reach for `Date#getHours` again, which is the bug the docblock
 * at the top of this file records: detection stayed right and the printed time
 * went wrong, so nothing failed — it just read 03:00 to an organiser abroad.
 * Returns '' when the timestamp cannot be read, which callers treat as "no time
 * to show".
 */
export function hhmmInZone(iso: string, tz: string): string {
  const minutes = minutesIntoDayInZone(iso, tz);
  if (minutes === null) return '';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Each side's name, by side key: a Fighter's name, or a team's, from any card that carries it.
 * The person check's per-entry lines name an entry the same way (`person-clashes.ts`).
 */
export function namesBySide(
  matches: ReadonlyArray<
    Pick<
      ScheduleMatchForConflict,
      'redSideId' | 'blueSideId' | 'redFighterName' | 'blueFighterName'
    >
  >,
): Map<string, string> {
  const nameBySide = new Map<string, string>();
  for (const m of matches) {
    if (m.redSideId && m.redFighterName) nameBySide.set(m.redSideId, m.redFighterName);
    if (m.blueSideId && m.blueFighterName) nameBySide.set(m.blueSideId, m.blueFighterName);
  }
  return nameBySide;
}

/**
 * Find every pair of scheduled matches that share a side AND overlap
 * in time. The conflict's `personName` is always a human-readable
 * label — never a registration UUID. When the offending match doesn't
 * carry the fighter's name (bracket matches sometimes don't), we cross-
 * reference every other match in the schedule first. Only when no match
 * anywhere has the name do we fall through to "Unknown fighter".
 */
export function detectConflicts(
  matches: ScheduleMatchForConflict[],
  tz: string,
  unknownFighterLabel: string,
): Conflict[] {
  const nameBySide = namesBySide(matches);

  const conflicts: Conflict[] = [];
  // A voided bout is not happening, so it cannot double-book anybody. Voiding
  // writes `status` and nothing else — it leaves `lice_id` and `scheduled_at`
  // in place — and the grid payload has no status filter, so a cancelled fight
  // arrived here as an occupant and could raise a conflict against a real one.
  // The server has always excluded voided from its own occupancy query; this is
  // the same rule on the same data.
  const scheduled = matches.filter((m) => m.scheduledAt && m.liceId && m.status !== 'voided');
  for (let i = 0; i < scheduled.length; i++) {
    for (let j = i + 1; j < scheduled.length; j++) {
      const a = scheduled[i]!;
      const b = scheduled[j]!;
      // A side not known yet (null) is nobody: two placeholders do not clash.
      const aFighters = [a.redSideId, a.blueSideId].filter((s): s is string => !!s);
      const bFighters = [b.redSideId, b.blueSideId].filter((s): s is string => !!s);
      const shared = aFighters.filter((f) => bFighters.includes(f));
      if (shared.length === 0) continue;
      const aStart = new Date(a.scheduledAt!).getTime();
      const aEnd = aStart + a.durationMinutes * 60_000;
      const bStart = new Date(b.scheduledAt!).getTime();
      const bEnd = bStart + b.durationMinutes * 60_000;
      if (aStart < bEnd && bStart < aEnd) {
        conflicts.push({
          matchA: conflictLabel(a),
          matchB: conflictLabel(b),
          matchIds: [a.id, b.id],
          personName: nameBySide.get(shared[0]!) ?? unknownFighterLabel,
          // The later start: a bout that began earlier is not yet double-booked.
          time: hhmmInZone(new Date(Math.max(aStart, bStart)).toISOString(), tz),
        });
      }
    }
  }
  return conflicts;
}
