import { ConflictException } from '@nestjs/common';
import { whoGoesOn } from '@myclash/rules/results';
import type { SwissStandingsWireRow } from '@myclash/types/pool-standings';
import type { TieWords } from './pool-rounds/round-cut';

/** The code of the refusal below; the bracket page shows its `ties` and asks who takes the seats. */
export const LEVEL_AT_CUT = 'level_at_cut';

/**
 * Level at the last bracket seat, and the organiser did not say who takes it (operator, 2026-12-25):
 * the fill stops, and nothing is written. The answer goes to `POST tournaments/:id/level-picks`.
 */
export class LevelAtCut extends ConflictException {
  constructor(readonly ties: TieWords[]) {
    super({
      code: LEVEL_AT_CUT,
      message: 'Entrants are exactly level at the last bracket seat: say who takes it first.',
      ties,
    });
  }
}

/** Who is level at the last seat of a bracket a Swiss phase fills; the Swiss standings move nobody. */
export function swissSeatTies(
  rows: readonly SwissStandingsWireRow[],
  seatCount: number,
): TieWords[] {
  const order = rows.map((row) => ({
    entrantId: row.entrantId,
    rank: row.rank,
    levelWithAbove: row.levelWithAbove === true,
  }));
  const cut = { goOn: seatCount, by: 'overall', tiers: null } as const;
  const { ties } = whoGoesOn({ order, byPool: [], cut, out: new Set() });
  const rowOf = new Map(rows.map((row) => [row.entrantId, row]));
  return ties.map(({ poolId, places, entrantIds }) => ({
    into: 'upper',
    part: 0,
    poolId,
    poolName: null,
    places,
    entrantIds,
    names: entrantIds.map((id) => rowOf.get(id)?.displayName ?? ''),
    clubs: entrantIds.map((id) => rowOf.get(id)?.club?.name ?? null),
  }));
}
