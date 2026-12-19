/**
 * tournament-delete-action.ts — `delete_tournament`, Claude's draft that deletes a Tournament (slice
 * S5; rulings 1049, 1050, 1059.6; review M3). Marie tells Claude "delete the Sabre Open". The draft
 * stores the Tournament's name and what its delete takes with it as counted then: its
 * registrations (every status, the waiting list too), its teams and its bouts, which the database
 * deletes by cascade (`registrations`, `teams` and `phases` → `matches`, ON DELETE CASCADE). Its
 * entry is plugged into the row kinds' frame (`row-actions.ts`).
 *
 * The owner's own rules (`tournamentDeleteRefusal`, the Delete button's) are asked at the tool and
 * before Apply's claim, and refuse as 409s of ours, `tournament_started` and
 * `tournament_has_results`, which the page words: the owner's 403 would read as "only admins".
 * Apply refuses when the Tournament is gone, renamed, or a count changed since it was shown (not
 * as shown). It writes through `deleteTournament`.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import {
  tournamentDeleteRefusal,
  type TournamentDeleteRule,
} from '../events/tournament-delete-rules';
import type { RowKind, RowMisfit } from './row-actions';
import { readTournamentNow, type TournamentNow } from './tournament-status-action';

type Action = Record<string, unknown>;

/** Claude's words of each rule that refuses a Tournament's delete: a code and words with no id. */
export const TOURNAMENT_DELETE_REFUSALS: Record<
  TournamentDeleteRule,
  { code: TournamentDeleteRule; message: string }
> = {
  tournament_started: {
    code: 'tournament_started',
    message: 'This Tournament has started, ended or been archived: it cannot be deleted.',
  },
  tournament_has_results: {
    code: 'tournament_has_results',
    message:
      'A bout of this Tournament has started: it cannot be deleted, because its results would go ' +
      'with it.',
  },
};

/** What deleting a Tournament takes with it. */
export interface TournamentReach {
  registrations: number;
  teams: number;
  bouts: number;
}

const COUNTED = ['registrations', 'teams', 'bouts'] as const;

/** How many rows of `table` have `column` in `ids`. */
async function countOf(db: SupabaseClient, table: string, column: string, ids: string[]) {
  const { count, error } = await db
    .from(table)
    .select('id', { count: 'exact', head: true })
    .in(column, ids);
  if (error) throw databaseFailed(`the read of ${table}`, error);
  return count ?? 0;
}

/**
 * The one read of a Tournament's reach, that Claude's delete draft stores when it is drafted and
 * Apply reads again: any count changed since refuses as "not as shown".
 */
export async function tournamentReach(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TournamentReach> {
  const { data, error } = await db.from('phases').select('id').eq('tournament_id', tournamentId);
  if (error) throw databaseFailed('the read of phases', error);
  const phaseIds = ((data ?? []) as Array<{ id: string }>).map((phase) => phase.id);
  return {
    registrations: await countOf(db, 'registrations', 'tournament_id', [tournamentId]),
    teams: await countOf(db, 'teams', 'tournament_id', [tournamentId]),
    bouts: phaseIds.length === 0 ? 0 : await countOf(db, 'matches', 'phase_id', phaseIds),
  };
}

/** The `delete_tournament` action of `tournament`, with its name and its reach as read now. */
export function deleteTournamentAction(tournament: TournamentNow, reach: TournamentReach): Action {
  return {
    kind: 'delete_tournament',
    tournamentId: tournament.id,
    name: tournament.name,
    ...reach,
  };
}

export const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 0;

/** The Tournament it names (its id is checked by `checkIds`), the name it had, the three counts. */
function deleteFaults(action: Action): string[] {
  const faults: string[] = [];
  if (typeof action['tournamentId'] !== 'string') {
    faults.push('A Tournament delete names its Tournament');
  }
  if (typeof action['name'] !== 'string' || action['name'] === '') {
    faults.push('A Tournament delete must hold the name the Tournament had when it was made');
  }
  if (!COUNTED.every((count) => isCount(action[count]))) {
    faults.push(
      'A Tournament delete must hold what goes with it: its registrations, teams and bouts',
    );
  }
  return faults;
}

/**
 * Why a checked delete does not fit the Tournament as it is now: it is gone, another Event's or
 * renamed (not as shown); the owner's rule refuses it (its code, in our words); a count changed
 * (not as shown). The rule is asked before the counts: its words say why.
 */
async function deleteMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
): Promise<RowMisfit | null> {
  const now = await readTournamentNow(db, eventId, String(action['tournamentId']));
  if (!now || now.name !== action['name']) return { changed: true };
  const rule = await tournamentDeleteRefusal(db, now);
  if (rule) return { conflict: { ...TOURNAMENT_DELETE_REFUSALS[rule] } };
  const reach = await tournamentReach(db, now.id);
  return COUNTED.every((count) => reach[count] === action[count]) ? null : { changed: true };
}

/** The owner's 403 of a rule (`tournamentDeleteForbidden`): its code, else null. */
function ruleOf(error: unknown): TournamentDeleteRule | null {
  if (!(error instanceof ForbiddenException)) return null;
  const code = (error.getResponse() as { code?: unknown }).code;
  return code === 'tournament_started' || code === 'tournament_has_results' ? code : null;
}

/**
 * Apply's write, through the owner. The races: a bout that starts, or a Tournament that starts,
 * between Apply's last check and the owner's is the owner's 403 of its rule, before any write: it
 * is said as our coded 409, never as the admin bar's "only admins". The owner's delete writes only
 * from a planning status, so a Tournament that starts between the owner's check and its delete is
 * not deleted and is the same 403 (`tournament_started`). One window stays open: a bout that
 * STARTS between the owner's `hasRecordedResults` and its delete is deleted with its exchanges;
 * closing it needs a trigger or a database function, not this slice. A Registration (or a team, or
 * a bout) that lands between Apply's count and the owner's delete is deleted with the Tournament,
 * without a word: the delete is one statement, and nothing counts again in between. A Tournament
 * deleted in between is the owner's 404, which `applyRowAction` words as "the Event changed"; one
 * deleted between the owner's read and its delete matches no row and answers the owner's 403
 * `tournament_started` (no second read, by choice), said as our 409.
 */
export const DELETE_TOURNAMENT: RowKind = {
  faults: deleteFaults,
  misfit: deleteMisfit,
  apply: async (owners, _eventId, actorUserId, action) => {
    try {
      return await owners.events.deleteTournament(String(action['tournamentId']), actorUserId);
    } catch (error) {
      const rule = ruleOf(error);
      if (rule) throw new ConflictException({ ...TOURNAMENT_DELETE_REFUSALS[rule] });
      throw error;
    }
  },
};
