/**
 * pool-round-draw-action.ts — `draw_pool_round`, Claude's draft that draws pool round 2 or 3, or draws it
 * again (slice S7; rulings 1049, 1050, 1062.4 to 1062.10). On Saturday Marie says "draw round 2". The
 * draft holds how the Pools are made and what is kept apart, the picks of the ties, who goes on in order
 * and by name, each Pool with its seats, what goes with the change, and whether the public may open the
 * Tournament: then each Fighter gets a message. Who sits in which Pool is drawn at the yes. Its entry is
 * plugged into `ROW_KINDS`.
 *
 * The owner is "Draw round 2" (`BoutWritesService.drawRound`), asked `checkDrawRound` by the tool, before
 * Apply's claim and at its write: `pool-round-action.ts` says how the answers are compared. It holds names,
 * so nobody edits its actions (`assertActionsEditable`).
 *
 * A bout of the round that started, ended or was forfeited refuses: a draft never deletes one. No count of
 * bouts to discard is ever sent, whatever the action holds (`requestOf`), and the save refuses one.
 *
 * Accepted: a result corrected in the milliseconds between Apply's last check and the write draws the new
 * field, as on the Pools page. So does a colleague who prepares the round again in that window: the draw
 * fills its Pools as they are then.
 */
import type { ReadableDraftAction } from '@myclash/types';
import type { PoolRound } from '@myclash/types/tournament-format';
import { z } from 'zod';
import { isUuidShape } from '../../common/uuid-shape';
import { drawRoundSchema, type DrawRoundDto } from '../phases/pool-rounds/pool-rounds.dto';
import type { CheckedEntrant, DrawCheck } from '../phases/pool-rounds/round-checks';
import { readablePerson } from './draft-report';
import {
  lossesOf,
  readableRound,
  ROUND_LIST_MAX,
  ROUND_SHAPE,
  roundMisfit,
  roundWritten,
  shapeFaults,
  type RoundTournament,
} from './pool-round-action';
import type { RowKind } from './row-actions';

type Action = Record<string, unknown>;

/** Who goes on into a level, best first. */
const goOn = z
  .array(
    z.strictObject({
      entrantId: z.string().refine(isUuidShape),
      name: z.string(),
      /** When another of the round before has that name; null: no club. Never a team's. */
      club: z.string().nullable().optional(),
    }),
  )
  .max(ROUND_LIST_MAX);

const DRAW = z.strictObject({
  kind: z.literal('draw_pool_round'),
  ...ROUND_SHAPE,
  /** The request, as the Pools page sends it, and never a count of fought bouts to discard. */
  ask: drawRoundSchema.refine(({ again }) => again?.discardScoredResults === undefined),
  goOn,
  goOnLower: goOn,
  /** The round has its Pools already; false: the draw prepares it first. */
  prepared: z.boolean(),
  /** When the round was drawn, as the database says it; null when it is not. */
  drawnAt: z.string().nullable(),
  /** The public may open the Tournament: the draw tells its Fighters. */
  isPublic: z.boolean(),
});
type DrawAction = z.infer<typeof DRAW>;

/** The request of an action, its `again` made anew: whatever else it holds is never sent. */
const requestOf = ({ again, ...ask }: DrawRoundDto): DrawRoundDto =>
  again ? { ...ask, again: { drawnAt: again.drawnAt } } : ask;

/** The `draw_pool_round` action of `ask`, from what the owner answers it would do. */
export function drawRoundAction(
  tournament: RoundTournament,
  round: PoolRound,
  ask: DrawRoundDto,
  check: DrawCheck,
): Action {
  const named = ({ entrantId, name, club, nameShared }: CheckedEntrant) => ({
    entrantId,
    name,
    ...(nameShared && check.kind === 'individual' ? { club } : {}),
  });
  return {
    kind: 'draw_pool_round',
    tournamentId: tournament.id,
    name: tournament.name,
    round,
    entrantKind: check.kind,
    ask: requestOf(ask),
    goOn: check.upper.map(named),
    goOnLower: check.lower.map(named),
    pools: check.pools,
    prepared: check.prepared,
    drawnAt: check.drawnAt,
    isPublic: tournament.isPublic,
    ...lossesOf(check),
  };
}

export const DRAW_POOL_ROUND: RowKind = {
  faults: (action) => shapeFaults(DRAW, action),
  misfit: (db, eventId, action, { boutWrites }, actorUserId) => {
    const { round, ask } = action as DrawAction;
    return roundMisfit(db, eventId, action, async (tournament) => {
      const request = requestOf(ask);
      const check = await boutWrites.checkDrawRound(tournament.id, round, request, actorUserId);
      return drawRoundAction(tournament, round, ask, check);
    });
  },
  apply: ({ boutWrites }, _eventId, actorUserId, action) => {
    const { tournamentId, round, ask } = action as DrawAction;
    return roundWritten(() =>
      boutWrites.drawRound(tournamentId, round, requestOf(ask), actorUserId),
    );
  },
};

/** A `draw_pool_round` action in words, as the draft stored it. */
export function readableDrawRound(action: Action): ReadableDraftAction {
  const { data } = DRAW.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  const { how, keepMetApart, keepClubsApart, again } = data.ask;
  const bouts = data.pools.reduce((n, { size }) => n + (size * (size - 1)) / 2, 0);
  return {
    kind: 'draw_pool_round',
    ...readableRound(data),
    goOn: data.goOn.map(readablePerson),
    goOnLower: data.goOnLower.map(readablePerson),
    how,
    keepMetApart,
    keepClubsApart,
    prepared: data.prepared,
    again: again !== undefined,
    told: data.isPublic,
    // A bout that stands may have a time already: only then does a name in it move a referee.
    mayMoveReferees: bouts > data.newBoutsWithoutTime,
  };
}
