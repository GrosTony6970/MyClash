import { describe, it, expect } from 'vitest';
import { detectConflicts, type ScheduleMatchForConflict } from './conflict-detection';

const TZ = 'Europe/Paris';
const UNKNOWN = 'Unknown fighter';

let idSeq = 0;
function buildMatch(over: Partial<ScheduleMatchForConflict>): ScheduleMatchForConflict {
  return {
    // Unique by default. A shared default id would make the id-based tint
    // assertions below pass for the wrong reason.
    id: `m-${++idSeq}`,
    matchNumberLabel: 'M?',
    status: 'scheduled',
    liceId: 'lice-1',
    scheduledAt: '2026-05-29T10:30:00.000Z',
    durationMinutes: 10,
    redSideId: 'reg-red',
    blueSideId: 'reg-blue',
    redFighterName: 'Red Fighter',
    blueFighterName: 'Blue Fighter',
    ...over,
  };
}

describe('detectConflicts', () => {
  it('resolves the fighter name from another match when the offending match has it null', () => {
    // The exact prod repro: a bracket match A is double-booked with a
    // pool match B at 10:30. The bracket match doesn't carry the
    // fighter's name (its red/blueFighterName columns are null), but
    // the pool match does. The conflict line MUST render the name,
    // never the registration UUID.
    const matchA = buildMatch({
      matchNumberLabel: '2',
      redSideId: 'reg-shared',
      redFighterName: null,
      blueFighterName: null,
    });
    const matchB = buildMatch({
      matchNumberLabel: 'L1-PA-M2',
      redSideId: 'reg-shared',
      redFighterName: 'Alice Smith',
      blueFighterName: 'Bob Jones',
    });

    const conflicts = detectConflicts([matchA, matchB], TZ, UNKNOWN);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.personName).toBe('Alice Smith');
  });

  it('resolves the fighter name from the same match when present (happy path)', () => {
    const matchA = buildMatch({
      matchNumberLabel: 'L1-PA-M1',
      redSideId: 'reg-shared',
      redFighterName: 'Alice Smith',
    });
    const matchB = buildMatch({
      matchNumberLabel: 'L1-PA-M2',
      redSideId: 'reg-shared',
      redFighterName: 'Alice Smith',
    });

    const conflicts = detectConflicts([matchA, matchB], TZ, UNKNOWN);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.personName).toBe('Alice Smith');
  });

  it("never renders a registration UUID — falls back to 'Unknown fighter' when no match carries the name", () => {
    // Lock the "No raw IDs in UI" rule. If somehow the schedule has a
    // double-booking but NO match in the schedule carries the
    // fighter's name (genuinely orphaned data — should be impossible
    // in practice), we render a generic placeholder rather than the
    // UUID. The conflict still surfaces so the operator sees it.
    const matchA = buildMatch({
      matchNumberLabel: 'L1-PA-M1',
      redSideId: 'reg-shared',
      redFighterName: null,
      blueFighterName: null,
    });
    const matchB = buildMatch({
      matchNumberLabel: 'L1-PA-M2',
      redSideId: 'reg-shared',
      redFighterName: null,
      blueFighterName: null,
    });

    const conflicts = detectConflicts([matchA, matchB], TZ, UNKNOWN);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.personName).toBe(UNKNOWN);
    // Defensive: explicitly confirm the UUID never leaks.
    expect(conflicts[0]?.personName).not.toBe('reg-shared');
  });

  it('renders the conflict time in strict 24h HH:MM, never AM/PM', () => {
    // Per operator request: unify time display to 24h across the
    // schedule page. The conflict banner is one site; locking the
    // shape here protects against any locale or browser that would
    // otherwise hand us "10:30 AM".
    const matchA = buildMatch({
      matchNumberLabel: 'L1-PA-M1',
      scheduledAt: '2026-05-29T15:45:00.000Z',
      redSideId: 'reg-shared',
    });
    const matchB = buildMatch({
      matchNumberLabel: 'L1-PA-M2',
      scheduledAt: '2026-05-29T15:45:00.000Z',
      redSideId: 'reg-shared',
    });

    const conflicts = detectConflicts([matchA, matchB], TZ, UNKNOWN);

    expect(conflicts).toHaveLength(1);
    // 24h shape: two digits, colon, two digits. No AM/PM marker.
    expect(conflicts[0]?.time).toMatch(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
    expect(conflicts[0]?.time?.toUpperCase()).not.toContain('AM');
    expect(conflicts[0]?.time?.toUpperCase()).not.toContain('PM');
  });

  /**
   * The banner used to build its time with `Date#getHours`, which reads the
   * VIEWER's zone. Detection itself was never wrong — the overlap test is
   * epoch arithmetic — but the time an organiser was told to go and fix was.
   * These assert an absolute instant against a named zone, so they mean the
   * same thing on every machine and would have failed on the old code
   * regardless of where CI runs.
   */
  it("renders the time on the event wall clock, not the viewer's", () => {
    // 07:00Z is 09:00 in Paris (CEST, UTC+2) and 03:00 in New York.
    const at = '2026-05-29T07:00:00.000Z';
    const conflicts = detectConflicts(
      [
        buildMatch({ matchNumberLabel: 'M1', scheduledAt: at, redSideId: 'reg-shared' }),
        buildMatch({ matchNumberLabel: 'M2', scheduledAt: at, redSideId: 'reg-shared' }),
      ],
      'Europe/Paris',
      UNKNOWN,
    );

    expect(conflicts[0]?.time).toBe('09:00');
  });

  /**
   * The banner names a bout the way its card does. Every card on the board
   * prints `roundCode || matchNumberLabel`; the banner printed the bare
   * `matchNumberLabel`, so it called the same fight something else.
   */
  it('names a bout by the code its card shows, not the bare number', () => {
    const conflicts = detectConflicts(
      [
        buildMatch({ matchNumberLabel: '2', roundCode: 'LSW-B-QF-M2', redSideId: 'reg-x' }),
        buildMatch({ matchNumberLabel: '5', roundCode: 'SSW-P1-M5', redSideId: 'reg-x' }),
      ],
      TZ,
      UNKNOWN,
    );

    expect(conflicts).toHaveLength(1);
    expect([conflicts[0]?.matchA, conflicts[0]?.matchB]).toEqual(['LSW-B-QF-M2', 'SSW-P1-M5']);
  });

  it('falls back to the bare number when a bout carries no round code', () => {
    const conflicts = detectConflicts(
      [
        buildMatch({ matchNumberLabel: 'L1-PA-M1', redSideId: 'reg-x' }),
        buildMatch({ matchNumberLabel: 'L1-PA-M2', redSideId: 'reg-x' }),
      ],
      TZ,
      UNKNOWN,
    );

    expect([conflicts[0]?.matchA, conflicts[0]?.matchB]).toEqual(['L1-PA-M1', 'L1-PA-M2']);
  });

  /**
   * The grid tints the cards a conflict names. It used to match them by label,
   * and `matchNumberLabel` is not unique across tournaments — two tournaments
   * can each hold a match "2", so one conflict tinted both pairs. The conflict
   * now carries the ids it means.
   */
  it('carries the ids of the two bouts, so the grid tints those cards and no others', () => {
    const conflicts = detectConflicts(
      [
        buildMatch({ id: 'longsword-2', matchNumberLabel: '2', redSideId: 'reg-x' }),
        buildMatch({ id: 'longsword-7', matchNumberLabel: '7', redSideId: 'reg-x' }),
        // Same visible label as the first, different tournament, no shared
        // fighter — it must not be dragged into the conflict by its label.
        buildMatch({
          id: 'sidesword-2',
          matchNumberLabel: '2',
          redSideId: 'reg-other-a',
          blueSideId: 'reg-other-b',
        }),
      ],
      TZ,
      UNKNOWN,
    );

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.matchIds).toEqual(['longsword-2', 'longsword-7']);
  });

  /**
   * The line prints when the two begin to overlap. It printed bout A's start: a bout at 10:00 that
   * runs into one at 10:05 read "at 10:00", when the Fighter was still free.
   */
  it('prints the start of the overlap, the later of the two starts', () => {
    const conflicts = detectConflicts(
      [
        buildMatch({ scheduledAt: '2026-05-29T08:00:00.000Z', redSideId: 'reg-x' }),
        buildMatch({ scheduledAt: '2026-05-29T08:05:00.000Z', redSideId: 'reg-x' }),
      ],
      'America/New_York',
      UNKNOWN,
    );

    expect(conflicts[0]?.time).toBe('04:05');
  });

  /**
   * Voiding a match writes `status` and nothing else — `lice_id` and
   * `scheduled_at` stay — and the grid payload has no status filter, so a
   * cancelled fight reached the banner as a real occupant. The server has
   * always excluded voided from its own occupancy query.
   */
  it('ignores a voided bout, which is not happening and cannot double-book anyone', () => {
    const conflicts = detectConflicts(
      [
        buildMatch({ matchNumberLabel: 'L1-PA-M1', redSideId: 'reg-x' }),
        buildMatch({ matchNumberLabel: 'L1-PA-M2', redSideId: 'reg-x', status: 'voided' }),
      ],
      TZ,
      UNKNOWN,
    );

    expect(conflicts).toEqual([]);
  });

  it('still reports a conflict between two completed bouts', () => {
    // Only `voided` is excluded. A completed bout really did occupy the strip,
    // and the server's occupancy query agrees — it filters `voided`, not status
    // in general.
    const conflicts = detectConflicts(
      [
        buildMatch({
          matchNumberLabel: 'L1-PA-M1',
          redSideId: 'reg-x',
          status: 'completed',
        }),
        buildMatch({
          matchNumberLabel: 'L1-PA-M2',
          redSideId: 'reg-x',
          status: 'completed',
        }),
      ],
      TZ,
      UNKNOWN,
    );

    expect(conflicts).toHaveLength(1);
  });

  it('follows the event zone rather than a fixed offset', () => {
    const at = '2026-05-29T07:00:00.000Z';
    const conflicts = detectConflicts(
      [
        buildMatch({ matchNumberLabel: 'M1', scheduledAt: at, redSideId: 'reg-shared' }),
        buildMatch({ matchNumberLabel: 'M2', scheduledAt: at, redSideId: 'reg-shared' }),
      ],
      'America/New_York',
      UNKNOWN,
    );

    expect(conflicts[0]?.time).toBe('03:00');
  });
});

/**
 * The schedule answer names each side by its side key (`ScheduleGridMatch.redSideId`,
 * apps/api/src/modules/schedule/schedule-grid-match.ts). The board read `redRegistrationId`, which
 * the answer no longer sends, so every double-booking went unmarked, for individual Tournaments
 * too. These rows are the answer as it arrives, parsed from JSON, not typed by hand.
 */
describe('detectConflicts over the schedule answer', () => {
  const wire = (over: Record<string, unknown>) =>
    JSON.parse(
      JSON.stringify({
        id: `w-${++idSeq}`,
        matchNumberLabel: 'M?',
        roundCode: 'LSW-P1-M1',
        status: 'scheduled',
        liceId: 'lice-1',
        scheduledAt: '2026-05-29T10:30:00.000Z',
        startedAt: null,
        endedAt: null,
        redFighterName: 'Red Fighter',
        blueFighterName: 'Blue Fighter',
        redSideId: 'reg-red',
        blueSideId: 'reg-blue',
        tournamentName: 'Longsword',
        tournamentColor: null,
        tournamentSlug: 'longsword',
        durationMinutes: 10,
        plannedDurationOverrideMinutes: null,
        phaseType: 'pool',
        poolId: null,
        poolName: null,
        poolRestMinutes: null,
        ...over,
      }),
    ) as ScheduleMatchForConflict;

  it('still marks a Fighter booked in two bouts at once', () => {
    const conflicts = detectConflicts(
      [
        wire({ redSideId: 'reg-anna', redFighterName: 'Anna Roux' }),
        wire({ blueSideId: 'reg-anna', blueFighterName: 'Anna Roux', liceId: 'lice-2' }),
      ],
      TZ,
      UNKNOWN,
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.personName).toBe('Anna Roux');
  });

  it('marks a team booked in two bouts at once, by its team name', () => {
    const conflicts = detectConflicts(
      [
        wire({ redSideId: 'team-lyon', redFighterName: 'Lyon Blades' }),
        wire({ redSideId: 'team-lyon', redFighterName: 'Lyon Blades', liceId: 'lice-2' }),
      ],
      TZ,
      UNKNOWN,
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.personName).toBe('Lyon Blades');
  });

  it('marks no clash between two bouts whose sides are not known yet', () => {
    const placeholder = { redSideId: null, blueSideId: null };
    expect(
      detectConflicts([wire(placeholder), wire({ ...placeholder, liceId: 'lice-2' })], TZ, UNKNOWN),
    ).toEqual([]);
  });
});
