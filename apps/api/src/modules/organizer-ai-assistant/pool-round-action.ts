/**
 * pool-round-action.ts — what Claude's two drafts of a later pool round share (slice S7; rulings 1049,
 * 1050, 1062): `prepare_pool_round` (`pool-round-prepare-action.ts`) and `draw_pool_round`
 * (`pool-round-draw-action.ts`).
 *
 * The owner is its own pre-check (ruling 1062.1): the draft holds what `BoutWritesService` answered when
 * it was asked what it would do, and Apply asks it again. One builder makes the action, for the tool and
 * for Apply; the two are compared whole (`sameAction`), so whatever moved in between (a withdrawal, a
 * corrected result, a Pool renamed or placed) refuses as "not as shown".
 *
 * The owners ask no role and take any Tournament's id: `readRoundTournament` reads it by its Event first,
 * and an owner is never asked about another Event's.
 *
 * Nothing an owner says is passed as it is. Before the claim, a refusal of its check is one of ours by its
 * code (`ROUND_REFUSALS`, ruling 1062.9), or "not as shown". At its write, which comes after the claim, it
 * is one of ours too, and never says that nothing was changed: a draw prepares the round first when nobody
 * has, and may then refuse.
 */
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  type HttpException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { ReadablePoolRound } from '@myclash/types';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { databaseFailed } from '../../common/database-failed';
import { isOver } from '../../common/live-status';
import { storedKind } from '../events/tournament-kind';
import { shownName } from '../persons/person-by-name';
import type { RoundLosses } from '../phases/pool-rounds/round-checks';
import type { TournamentToEnter } from './registrations-add-action';
import type { RowMisfit } from './row-actions';

type Action = Record<string, unknown>;

/** The Tournament a pool round is prepared or drawn in: may the public open it, beside the rest? */
export interface RoundTournament extends TournamentToEnter {
  isPublic: boolean;
}

/** The Event's Tournament `tournamentId` as it is now; null when the Event has none of that id. */
export async function readRoundTournament(
  db: SupabaseClient,
  eventId: string,
  tournamentId: string,
): Promise<RoundTournament | null> {
  const { data, error } = await db
    .from('tournaments')
    .select('id, name, status, entrant_kind, events(status, event_kind)')
    .eq('id', tournamentId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) return null;
  const { id, name, status, entrant_kind } = data as unknown as {
    id: string;
    name: string;
    status: string;
    entrant_kind: unknown;
  };
  const isPublic = isPublicTournamentEmbed(data);
  return { id, name, status, entrantKind: storedKind(entrant_kind), isPublic };
}

const LOOK = 'Look at the round on the Pools page of MyClash, then ask for a new draft.';

/** The owners' refusals the person may read at Apply, in our words: they name no id. */
export const ROUND_REFUSALS = {
  round_not_over:
    'The pool round before is not over any more, and every bout of it is finished before a draw. ' +
    LOOK,
  later_round_drawn: 'A later pool round is drawn, so this one can no longer change.',
  scored_bouts_would_be_discarded:
    'A bout of this pool round has started, ended or been forfeited, and a draft never draws over it. ' +
    'Draw the round again on the Pools page of MyClash, where their number is shown.',
  round_already_drawn: `This pool round was drawn since this draft was shown. ${LOOK}`,
  round_changed_meanwhile:
    'This pool round, or what it is made from, changed while this draft was applied. ' + LOOK,
} as const;
type RoundRefusal = keyof typeof ROUND_REFUSALS;

const ourRefusal = (code: RoundRefusal) => ({ code, message: ROUND_REFUSALS[code] });
const isOurs = (code: string): code is RoundRefusal => Object.hasOwn(ROUND_REFUSALS, code);

/**
 * The code and the words of an owner's refusal: its 400, 404 or 409. Null for anything else, a failed
 * read too (`databaseFailed`'s 400): that is no refusal, and says nothing of the round.
 */
export function ownerRefusal(error: unknown): { code: string; message: string } | null {
  const refused =
    error instanceof ConflictException ||
    error instanceof BadRequestException ||
    error instanceof NotFoundException;
  if (!refused) return null;
  const { code } = (error as HttpException).getResponse() as { code?: unknown };
  return code === DATABASE_REFUSED_CODE
    ? null
    : { code: String(code), message: (error as Error).message };
}

/** The stored action and one built now, as the database stores both, whatever their keys' order. */
export const sameAction = (stored: unknown, built: unknown): boolean =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(stored)), JSON.parse(JSON.stringify(built)));

/**
 * Why Apply would refuse the draft of a pool round now, or null. The Tournament first, by its Event:
 * gone, another Event's, renamed or over is "not as shown", and the owner is not asked. Then the action
 * `build` makes now from what the owner answers, compared whole.
 */
export async function roundMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  build: (tournament: RoundTournament) => Promise<Action>,
): Promise<RowMisfit | null> {
  const now = await readRoundTournament(db, eventId, String(action['tournamentId']));
  if (!now || now.name !== action['name'] || isOver(now.status)) return { changed: true };
  let built: Action;
  try {
    built = await build(now);
  } catch (error) {
    const refusal = ownerRefusal(error);
    if (!refusal) throw error;
    return isOurs(refusal.code) ? { conflict: ourRefusal(refusal.code) } : { changed: true };
  }
  return sameAction(action, built) ? null : { changed: true };
}

/**
 * An owner's write of a pool round, its refusal in our words. The race: a bout, a result, a withdrawal or
 * another draw that lands between Apply's last check and the write. A code that is not ours means that the
 * ground moved: `round_changed_meanwhile`.
 */
export async function roundWritten<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const refusal = ownerRefusal(error);
    if (!refusal) throw error;
    const code = isOurs(refusal.code) ? refusal.code : 'round_changed_meanwhile';
    throw new ConflictException(ourRefusal(code));
  }
}

const count = z.number().int().min(0);
const tier = z.enum(['upper', 'lower']).nullable();
/** At most this many entries in a list of a pool round: the owners' own cap (`pool-rounds.dto.ts`). */
export const ROUND_LIST_MAX = 500;

/** The fields the two actions share. The Tournament's id is checked by `checkIds`. */
export const ROUND_SHAPE = {
  tournamentId: z.string(),
  name: z.string().min(1),
  round: z.union([z.literal(2), z.literal(3)]),
  entrantKind: z.enum(['individual', 'team']),
  /** The Pools as the write leaves them. */
  pools: z
    .array(z.strictObject({ number: count, name: z.string(), size: count, tier }))
    .max(ROUND_LIST_MAX),
  placedBoutsGone: count,
  poolsGone: z.array(z.strictObject({ name: z.string(), tier })).max(ROUND_LIST_MAX),
  dutiesGone: count,
  newBoutsWithoutTime: count,
  renumbers: z.boolean(),
};
type RoundAction = z.infer<z.ZodObject<typeof ROUND_SHAPE>>;

/** What is wrong with a stored action's shape, by field: what it holds there is never quoted. */
export function shapeFaults(
  schema: z.ZodType,
  action: Action,
  draft = 'A pool round draft',
): string[] {
  const parsed = schema.safeParse(action);
  if (parsed.success) return [];
  const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
  return [...fields].map((field) =>
    field === undefined
      ? `${draft} holds something MyClash does not know`
      : `${draft} must hold the ${String(field)} MyClash gave it`,
  );
}

/** What the owner says a write takes or leaves, as both actions hold it. */
export const lossesOf = (check: RoundLosses): RoundLosses => ({
  placedBoutsGone: check.placedBoutsGone,
  poolsGone: check.poolsGone,
  dutiesGone: check.dutiesGone,
  newBoutsWithoutTime: check.newBoutsWithoutTime,
  renumbers: check.renumbers,
});

/** What the two actions share, in words: a name that cannot be shown is absent. */
export function readableRound(action: RoundAction): ReadablePoolRound {
  const named = <P extends { name: string }>({ name, ...pool }: P) => {
    const shown = shownName(name);
    return { ...(shown ? { name: shown } : {}), ...pool };
  };
  return {
    tournament: shownName(action.name) ?? undefined,
    round: action.round,
    teams: action.entrantKind === 'team',
    pools: action.pools.map(named),
    poolsGone: action.poolsGone.map(named),
    placedBoutsGone: action.placedBoutsGone,
    dutiesGone: action.dutiesGone,
    newBoutsWithoutTime: action.newBoutsWithoutTime,
    renumbers: action.renumbers,
  };
}
