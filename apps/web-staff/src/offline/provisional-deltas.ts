import {
  isRowOfSide,
  type ExchangeRow,
  type MatchScoreCorrection,
  type Penalty,
} from '@myclash/ui';

/**
 * What the whole queue adds to each side's score: hits, cards and score corrections together.
 *
 * ONE OWNER. This used to take exchanges alone and its docblock explained that
 * a card contributed nothing because the pad could not price one. It can now,
 * so a caller that summed only the exchanges would present an incomplete number
 * as a whole one. Taking both lists is what makes that impossible to get wrong
 * by omission.
 *
 * A card's delta lands on the CARDED side, negative in the usual case — the
 * same arithmetic `recomputeMatchScore` does server-side. A card is placed by
 * its side key (`isRowOfSide`): a team's card names no Registration, and a
 * team side has none, so a Registration test would read `null === null` and
 * put it under both sides.
 *
 * No round filter here: this adds up the rows it is given. A queue can hold the
 * rows of more than one round since a best-of bout runs with no network (a
 * queued "Start round 2" between them), so `padSeries` gives this the rows of
 * ONE round (each queued row carries its `round_number`). The server filters by
 * round the same way (`recomputeBestOfRounds` scores only the open round's
 * hits and cards).
 *
 * An unpriced card carries `score_delta: 0` and so adds nothing here. That is
 * only honest if the caller shows the count `pendingRowsForMatch` returns
 * alongside it.
 */
export function provisionalDeltas(args: {
  exchanges: readonly ExchangeRow[];
  penalties: readonly Penalty[];
  corrections: readonly MatchScoreCorrection[];
  /** The bout's side keys (`sideKey`): a Registration id or a team id, null while unknown. */
  redSideId: string | null;
  blueSideId: string | null;
}): { red: number; blue: number } {
  const { exchanges, penalties, corrections, redSideId, blueSideId } = args;
  let red = 0;
  let blue = 0;
  for (const row of exchanges) {
    const striker = row.scoringSide;
    if (!striker) continue;
    if (striker === 'red') {
      red += row.scoreDelta ?? 0;
      blue += row.defenderDelta ?? 0;
    } else {
      blue += row.scoreDelta ?? 0;
      red += row.defenderDelta ?? 0;
    }
  }
  const beside = [
    ...penalties.map((row) => ({ row, points: row.score_delta })),
    ...corrections.map((row) => ({ row, points: row.points })),
  ];
  for (const { row, points } of beside) {
    if (row.voided) continue;
    // A side not known yet takes no row's points (`isRowOfSide`).
    if (isRowOfSide(row, redSideId)) red += points;
    if (isRowOfSide(row, blueSideId)) blue += points;
  }
  return { red, blue };
}

type Deltas = Parameters<typeof provisionalDeltas>[0];

/** The same for some of the rows: a list not given is empty. */
export const deltasOf = (
  { redSideId, blueSideId }: Pick<Deltas, 'redSideId' | 'blueSideId'>,
  rows: Partial<Pick<Deltas, 'exchanges' | 'penalties' | 'corrections'>>,
) =>
  provisionalDeltas({
    ...{ exchanges: [], penalties: [], corrections: [] },
    ...rows,
    redSideId,
    blueSideId,
  });
