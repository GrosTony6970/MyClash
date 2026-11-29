'use client';

import { useMemo } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { Conflict } from './conflict-detection';
import { personClashes, sideClashes } from './person-clashes';
import { poolBarWindows } from './pool-bar-windows';
import { buildRefereeConflictRows, type RefereeConflictRow } from './referee-conflict-rows';
import type { RefereeConflictInputsResult } from './schedule-reads';
import type { PoolBarRow, ScheduleMatch } from './schedule-types';

/** Stable identity, so a board with no referee findings does not hand its
 *  consumers a fresh array on every render. */
const NO_REFEREE_CONFLICTS: RefereeConflictRow[] = [];

export interface BoardConflicts {
  /** An entry booked twice at once, then a person booked on two sides at once. */
  conflicts: Conflict[];
  /** The person list could not be read and no list ever loaded: the person lines may miss. */
  personCheckUnavailable: boolean;
  /** Hard rule 8's live half. Empty while the person list is out or refused. */
  refereeConflicts: RefereeConflictRow[];
}

/**
 * Every warning the board derives from the cards on screen. CONFLICTS ARE DERIVED, not stored
 * (see `useScheduleData`): who fights for which side changes rarely, but WHEN each bout runs
 * changes on every drag, and every answer here depends on both.
 *
 * - The entry check (`sideClashes`: an entry's two bouts, or two of its blocks, at once; ruling
 *   1144) needs nothing but the bouts, so it runs while the person list is out or refused.
 * - The person check (`personClashes`) and the referee half read the person list
 *   (`usePersonSides`): by Person of the Event for the first, by Global Person for the second.
 * - Both spans of a Pool read its Pool-phase bars, on the Event's clock (`poolBarWindows`).
 */
export function useBoardConflicts(args: {
  matches: ScheduleMatch[];
  /** Null while the first read is out (`usePersonSides`). */
  inputs: RefereeConflictInputsResult | null;
  poolBars: PoolBarRow[];
  days: string[];
  eventTz: string;
}): BoardConflicts {
  const { matches, inputs, poolBars, days, eventTz } = args;
  const { t } = useI18n();
  // Passed into the pure modules, which the i18n lint rule cannot reach and which must not
  // carry English of their own.
  const unknownFighter = t('common.unknownName.fighter');
  const unknownReferee = t('common.unknownName.referee');
  const elimination = t('organizer.blockNames.elimination');
  const swiss = t('organizer.blockNames.swiss');

  const bars = useMemo(() => poolBarWindows(poolBars, days[0], eventTz), [poolBars, days, eventTz]);
  const conflicts = useMemo(() => {
    const words = { elimination, swiss, unknownPerson: unknownFighter };
    const board = { matches, poolBars: bars, tz: eventTz, words };
    const bySide = sideClashes(board);
    if (!inputs?.ok) return bySide;
    return [...bySide, ...personClashes({ ...board, sides: inputs.sides })];
  }, [matches, inputs, bars, eventTz, unknownFighter, elimination, swiss]);
  const refereeConflicts = useMemo(() => {
    if (!inputs?.ok) return NO_REFEREE_CONFLICTS;
    return buildRefereeConflictRows({
      matches,
      assignments: inputs.assignments,
      registrations: inputs.registrations,
      teamMembers: inputs.teamMembers,
      poolBars: bars,
      rules: inputs.rules,
      tz: eventTz,
      unknownPersonLabel: unknownReferee,
    });
  }, [matches, inputs, bars, eventTz, unknownReferee]);

  return {
    conflicts,
    personCheckUnavailable: inputs !== null && !inputs.ok,
    refereeConflicts,
  };
}
