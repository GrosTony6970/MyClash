/**
 * pool-round-prepare-action.ts — `prepare_pool_round`, Claude's draft that prepares pool round 2 or 3
 * (slice S7; rulings 1049, 1050, 1062.3). On Friday Marie says "prepare round 2 in four Pools": its Pools
 * and their bouts, with nobody in them, so that she gives them pistes and times. The draft holds the size
 * asked, how many go on, each Pool with its seats and level, how many Pools the round has already, and
 * what goes with the change. Its entry is plugged into `ROW_KINDS`.
 *
 * The owner is "Prepare round 2" (`BoutWritesService.prepareRound`), asked `checkPrepareRound` by the tool,
 * before Apply's claim and at its write: `pool-round-action.ts` says how the answers are compared. The
 * actions of this draft may be edited: whatever does not fit what the owner answers is refused at Apply.
 */
import type { ReadableDraftAction } from '@myclash/types';
import type { PoolRound } from '@myclash/types/tournament-format';
import { z } from 'zod';
import { prepareRoundSchema, type PrepareRoundDto } from '../phases/pool-rounds/pool-rounds.dto';
import type { PrepareCheck } from '../phases/pool-rounds/round-checks';
import {
  lossesOf,
  readableRound,
  ROUND_SHAPE,
  roundMisfit,
  roundWritten,
  shapeFaults,
} from './pool-round-action';
import type { TournamentToEnter } from './registrations-add-action';
import type { RowKind } from './row-actions';

type Action = Record<string, unknown>;

const PREPARE = z.strictObject({
  kind: z.literal('prepare_pool_round'),
  ...ROUND_SHAPE,
  /** The size asked, as the Pools page sends it. */
  ask: prepareRoundSchema,
  fighters: z.number().int().min(0),
  /** How many Pools the round has already; null: it is not prepared. */
  preparedPools: z.number().int().min(0).nullable(),
});
type PrepareAction = z.infer<typeof PREPARE>;

/** The `prepare_pool_round` action of `ask`, from what the owner answers it would do. */
export function prepareRoundAction(
  tournament: TournamentToEnter,
  round: PoolRound,
  ask: PrepareRoundDto,
  check: PrepareCheck,
): Action {
  return {
    kind: 'prepare_pool_round',
    tournamentId: tournament.id,
    name: tournament.name,
    round,
    entrantKind: check.kind,
    ask,
    fighters: check.fighters,
    preparedPools: check.was?.pools ?? null,
    pools: check.targets,
    ...lossesOf(check),
  };
}

export const PREPARE_POOL_ROUND: RowKind = {
  faults: (action) => shapeFaults(PREPARE, action),
  misfit: (db, eventId, action, { boutWrites }) => {
    const { round, ask } = action as PrepareAction;
    return roundMisfit(db, eventId, action, async (tournament) => {
      const check = await boutWrites.checkPrepareRound(tournament.id, round, ask);
      return prepareRoundAction(tournament, round, ask, check);
    });
  },
  apply: ({ boutWrites }, _eventId, _actorUserId, action) => {
    const { tournamentId, round, ask } = action as PrepareAction;
    return roundWritten(() => boutWrites.prepareRound(tournamentId, round, ask));
  },
};

/** A `prepare_pool_round` action in words, as the draft stored it. */
export function readablePrepareRound(action: Action): ReadableDraftAction {
  const { data } = PREPARE.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  const { fighters, preparedPools } = data;
  return { kind: 'prepare_pool_round', ...readableRound(data), fighters, preparedPools };
}
