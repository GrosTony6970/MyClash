/**
 * registrations-remove-action.ts — `unregister`, Claude's draft that takes people out of one Tournament
 * (slice S6; rulings 1049, 1050, 1061). Marie says "take Jean Martin out of the Longsword Open". The
 * draft stores the Tournament's name, who goes, how many bouts not yet fought go with each, and how
 * many different bouts that makes: two people of one list may meet in one. Its entry is plugged into
 * `ROW_KINDS`.
 *
 * The owner is "Unassign from" (`AssignmentsService.forceDeleteRegistration`). Its checks are asked with
 * `checkOnly`, for each person, by the tool and before Apply's claim and at its write: a bout they fight
 * or referee there that has started or ended, a forfeit that names them, a locked referee board with
 * referees on one of the bouts. Each is a 409 of ours, in our words and with names, never an id.
 *
 * Apply refuses as "not as shown" when the Tournament is gone, renamed, now of teams or over, when
 * somebody has left it or is renamed, and when another number of bouts would go. The entries are read by
 * the Tournament, and the Tournament by its Event, before any check of the owner's: its 404 names the id.
 *
 * Accepted: a voided bout is deleted and counted with the unplayed ones (no page voids a bout today), and
 * the people who would have met whoever leaves lose a bout.
 */
import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import type { DraftReport, ReadableDraftAction } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { isOver } from '../../common/live-status';
import { logReason } from '../../common/log-reason';
import { isUuidShape } from '../../common/uuid-shape';
import {
  isShownAs,
  personWords,
  shownName,
  type EventPerson,
  type ShownPerson,
} from '../persons/person-by-name';
import type { AssignmentsService } from '../registrations/assignments.service';
import { isRecord, nameFaults, readablePerson, recordsIn, reported } from './draft-report';
import { readTournamentToEnter, type TournamentToEnter } from './registrations-add-action';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';
import { isCount } from './tournament-delete-action';

type Action = Record<string, unknown>;

const logger = new Logger('RegistrationsDraft');

/** At most this many people in one draft: each is asked of the owner on their own. */
export const MAX_REMOVALS_PER_DRAFT = 20;

/** Somebody who may leave the Tournament: their entry there, named as the words show them. */
export interface Leaver extends ShownPerson {
  registrationId: string;
}

/** The owner's refusals in our words, by its code, in the order they are said. */
const REFUSALS = {
  registration_has_started_bouts: (names: string) =>
    `They fight or referee in a bout of this Tournament that has started or ended: ${names}. ` +
    'Withdraw them in MyClash, if they are not out already: the results stay.',
  registration_in_forfeit: (names: string) =>
    `A forfeit of this Tournament names them: ${names}. It stays in the results. Withdraw them in ` +
    'MyClash, if they are not out already.',
  referee_board_locked: (names: string) =>
    `The referees are locked, and a bout that would be deleted has some: ${names}. Unlock the ` +
    'referees first, with draft_referee_unlock or in MyClash.',
} as const;
type RemovalCode = keyof typeof REFUSALS;

/** What taking one person out would do: the bouts that go, or why it cannot be done. */
type Removal = { bouts: string[] } | { refused: RemovalCode } | { gone: true };

async function removalOf(
  assignments: AssignmentsService,
  registrationId: string,
): Promise<Removal> {
  try {
    return {
      bouts: await assignments.forceDeleteRegistration(registrationId, { checkOnly: true }),
    };
  } catch (cause) {
    if (cause instanceof NotFoundException) return { gone: true };
    if (!(cause instanceof ConflictException)) throw cause;
    const code = String((cause.getResponse() as { code?: unknown }).code);
    if (!Object.hasOwn(REFUSALS, code)) throw cause;
    return { refused: code as RemovalCode };
  }
}

/** A list of people as the owner's checks find it, with no write. */
export interface Removals {
  /** The bouts not yet fought that go with each, in the list's order; null: they cannot go. */
  bouts: (number | null)[];
  /** How many different bouts go in all. */
  total: number;
  /** Why some cannot go, by code, each naming its people. */
  refusals: { code: RemovalCode; message: string }[];
  /** Somebody left the Tournament since their entry was read. */
  gone: boolean;
}

/** Asks the owner about each person, all at once. */
export async function checkRemovals(
  assignments: AssignmentsService,
  leavers: readonly Leaver[],
): Promise<Removals> {
  const found = await Promise.all(
    leavers.map(({ registrationId }) => removalOf(assignments, registrationId)),
  );
  const refusals = (Object.keys(REFUSALS) as RemovalCode[]).flatMap((code) => {
    const names = leavers.filter((_, index) => {
      const one = found[index]!;
      return 'refused' in one && one.refused === code;
    });
    if (names.length === 0) return [];
    return [{ code, message: REFUSALS[code](names.map((one) => personWords(one)).join(', ')) }];
  });
  return {
    bouts: found.map((one) => ('bouts' in one ? one.bouts.length : null)),
    total: new Set(found.flatMap((one) => ('bouts' in one ? one.bouts : []))).size,
    refusals,
    gone: found.some((one) => 'gone' in one),
  };
}

/** The `unregister` action of `leavers`, whom the owner lets go with `bouts`. */
export function unregisterAction(
  tournament: TournamentToEnter,
  leavers: readonly Leaver[],
  { bouts, total }: Removals,
): Action {
  return {
    kind: 'unregister',
    tournamentId: tournament.id,
    name: tournament.name,
    entrants: leavers.map((leaver, index) => ({ ...leaver, bouts: bouts[index] })),
    bouts: total,
  };
}

/** The people a checked `unregister` action takes out, in its order. */
const leaversOf = (action: Action) =>
  action['entrants'] as unknown as (Leaver & { bouts: number })[];

/** The people of the draft, by their place in the list: their names are never quoted here. */
function leaverFaults(entrants: readonly unknown[]): string[] {
  const people = entrants.map((entrant) => (isRecord(entrant) ? entrant : {}));
  const faults = people.flatMap((leaver, index) => {
    const where = `Person ${index + 1}`;
    return [
      ...(isUuidShape(leaver['registrationId']) ? [] : [`${where} is nobody of the Tournament`]),
      ...nameFaults(leaver, where),
      ...(isCount(leaver['bouts']) ? [] : [`${where} must hold how many bouts go with them`]),
    ];
  });
  const once = new Set(people.map((leaver) => leaver['registrationId'])).size === people.length;
  return [...faults, ...(once ? [] : ['Nobody is taken out twice in one draft'])];
}

/** The Tournament it names (its id is checked by `checkIds`), its name then, the people, the bouts. */
function unregisterFaults(action: Action): string[] {
  const { tournamentId, name, entrants, bouts } = action;
  const faults: string[] = [];
  if (typeof tournamentId !== 'string') faults.push('A removal draft names its Tournament');
  if (typeof name !== 'string' || name === '') {
    faults.push('A removal draft must hold the name the Tournament had when it was made');
  }
  if (!isCount(bouts)) faults.push('A removal draft must hold how many bouts go');
  if (!Array.isArray(entrants) || entrants.length === 0) {
    return [...faults, 'A removal draft takes somebody out'];
  }
  if (entrants.length > MAX_REMOVALS_PER_DRAFT) {
    return [...faults, `At most ${MAX_REMOVALS_PER_DRAFT} people in one draft`];
  }
  return [...faults, ...leaverFaults(entrants)];
}

/** Is everybody of the list still in the Tournament, under the name, and the club if any, shown? */
async function leaversAsShown(
  db: SupabaseClient,
  tournamentId: string,
  leavers: readonly Leaver[],
): Promise<boolean> {
  const { data, error } = await db
    .from('registrations')
    .select('id, persons ( id, given_name, family_name, clubs ( name ) )')
    .eq('tournament_id', tournamentId)
    .in(
      'id',
      leavers.map(({ registrationId }) => registrationId),
    );
  if (error) throw databaseFailed('the read of registrations', error);
  const rows = (data ?? []) as unknown as { id: string; persons: EventPerson | null }[];
  const people = new Map(rows.map(({ id, persons }) => [id, persons]));
  return leavers.every((leaver) => {
    const person = people.get(leaver.registrationId);
    return !!person && isShownAs(person, leaver);
  });
}

/** Why a checked draft does not fit the Tournament as it is now (the file's header), or null. */
async function unregisterMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  { assignments }: RowOwners,
): Promise<RowMisfit | null> {
  const now = await readTournamentToEnter(db, eventId, String(action['tournamentId']));
  if (!now || now.name !== action['name']) return { changed: true };
  if (now.entrantKind === 'team' || isOver(now.status)) return { changed: true };
  const leavers = leaversOf(action);
  if (!(await leaversAsShown(db, now.id, leavers))) return { changed: true };
  const { bouts, total, refusals } = await checkRemovals(assignments, leavers);
  // Asked before the counts: its words say why. Whoever has left since has no count, so not as shown.
  if (refusals[0]) return { conflict: refusals[0] };
  const asShown = leavers.every((leaver, index) => leaver.bouts === bouts[index]);
  return asShown && total === action['bouts'] ? null : { changed: true };
}

/**
 * Apply's deletes, through the owner, one by one. Nothing thrown leaves the loop (review M6): whatever
 * stops one person is logged by their place and never their name, and reported by name, and the next
 * one goes on. The owner asks its checks again for each, and its delete spares a bout that starts after
 * them: that bout stays with its person, who is "not saved". The races, named: a bout made between
 * Apply's check and one's turn goes with them, though the words did not count it. Whoever is "not
 * saved" because their own delete was refused may have lost their other, unplayed bouts already: the
 * report's words say that a bout may be gone.
 */
async function takeAllOut({ assignments }: RowOwners, action: Action): Promise<DraftReport> {
  const report = { done: [], skipped: [], notSaved: [] } as DraftReport;
  for (const [index, leaver] of leaversOf(action).entries()) {
    try {
      await assignments.forceDeleteRegistration(leaver.registrationId);
      report.done.push(reported(leaver));
    } catch (cause) {
      logger.warn(`person ${index + 1} of the list not taken out: ${logReason(cause)}`);
      report.notSaved.push(reported(leaver));
    }
  }
  return report;
}

export const UNREGISTER: RowKind = {
  faults: unregisterFaults,
  misfit: unregisterMisfit,
  apply: (owners, _eventId, _actorUserId, action) => takeAllOut(owners, action),
};

/** An `unregister` action in words, as the draft stored it. */
export function readableUnregister(action: Action): ReadableDraftAction {
  const count = (value: unknown) => (isCount(value) ? value : 0);
  return {
    kind: 'unregister',
    tournament: shownName(action['name']) ?? undefined,
    entrants: recordsIn(action['entrants']).map((leaver) => ({
      ...readablePerson(leaver),
      bouts: count(leaver['bouts']),
    })),
    bouts: count(action['bouts']),
  };
}
