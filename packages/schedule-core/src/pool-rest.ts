/**
 * The one rest of a Pool (ADR-018): how long it is, and where in the queue it falls. The server lays a
 * Pool with it, and so does the schedule board when one is dropped from the Unscheduled list.
 */

/** What the planner's sheet says of the rest. */
export interface RestSheet {
  minRestMinutes: number;
  tournaments: ReadonlyArray<{ tournamentId: string; minRestMinutes?: number }>;
}

/**
 * The rest break a Pool of this Tournament takes in the middle of each piste's
 * queue, in minutes (ADR-018). Zero is no break.
 *
 * Same shape as `sheetLengthFor`: the Tournament's own number when its box has
 * one, the Event's otherwise. A Tournament box left blank reads the Event's; a
 * Tournament box holding 0 says this Tournament takes no break even where the
 * Event does, which is why absent and zero cannot be folded together.
 */
export function sheetRestFor(sheet: RestSheet, tournamentId: string): number {
  const row = sheet.tournaments.find((r) => r.tournamentId === tournamentId);
  return row?.minRestMinutes ?? sheet.minRestMinutes;
}

/**
 * How many bouts of a piste's queue run before its one rest break. Zero means
 * none, so a queue of one is never broken.
 *
 * Half the queue, rounded down: fifteen bouts break after the seventh, six after
 * the third. Exported because Generate lays a Pool by the same rule, and two
 * copies of "where the break goes" would be two answers for one Pool depending
 * on which door laid it.
 *
 * The QUEUE is one Pool's bouts on one piste, at every door — the break belongs
 * to the Pool, not to the piste (ADR-018). In the run window and on the board
 * that holds because a rest is taken only when the whole run is one Pool; for
 * Generate, because a unit is one Pool. None counts a piste's whole day.
 */
export function boutsBeforeRest(queueLength: number): number {
  return Math.floor(queueLength / 2);
}
