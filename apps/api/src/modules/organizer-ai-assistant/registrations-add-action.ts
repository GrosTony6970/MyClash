/**
 * registrations-add-action.ts — `register`, Claude's draft that enters a list of the Event's people in
 * one Tournament (slice S6; rulings 1049, 1050, 1061). Marie says "register them in the Longsword
 * Open". The draft stores the Tournament's name, who would be entered and with which seed, who is
 * left out and how they stand there already, the places left, whether its Pools are made and its bracket
 * drawn, all as read then. Its entry is plugged into `ROW_KINDS`.
 *
 * Apply refuses when the Tournament is gone, renamed or now of teams, when somebody of the list is
 * gone or renamed, or has another club than the one shown, and when its Pools were made or its bracket
 * drawn since: the words she said yes to said nothing of it (not as shown). It refuses with its own 409
 * when the Tournament is over, and when it has fewer places left than people still to enter: nobody is
 * put on the waiting list. Somebody entered since is skipped and reported. A seed that somebody there
 * has already is said and not refused: MyClash's own door takes it.
 *
 * The ids of the people come from the engine's own save only: nobody edits the actions of this draft
 * (`assertActionsEditable`). The Tournament is still read by its Event, and the people by theirs.
 */
import { ConflictException, Logger } from '@nestjs/common';
import type {
  DraftReport,
  DraftSkip,
  DraftSkipReason,
  ReadableDraftAction,
  ReportedPerson,
} from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { isOver } from '../../common/live-status';
import { logReason } from '../../common/log-reason';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { isUuidShape } from '../../common/uuid-shape';
import { storedKind, type EntrantKind } from '../events/tournament-kind';
import { ELIMINATION_PHASES } from '../format-progress/bracket-over';
import {
  clubShown,
  eventPersonName,
  readEventPeople,
  shownName,
  type ShownPerson,
} from '../persons/person-by-name';
import { placesOf, type TournamentPlaces } from '../registrations/places-left';
import { readablePerson, reported, skipOf } from './draft-report';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';

type Action = Record<string, unknown>;

const logger = new Logger('RegistrationsDraft');

/** At most this many people in one draft. */
export const MAX_ENTRANTS_PER_DRAFT = 300;

/** A person the draft enters: named as the roster names them. */
export interface Entrant extends ShownPerson {
  personId: string;
  seed?: number;
  /** Somebody in the Tournament had that seed when the draft was made. */
  seedTaken?: true;
}

/** A Tournament as an entry needs it: its kind and its status. */
export interface TournamentToEnter {
  id: string;
  name: string;
  status: string;
  entrantKind: EntrantKind;
}

/** The refusal of a Tournament that is over, by the tool and before Apply's claim. */
export const TOURNAMENT_OVER = {
  code: 'tournament_over',
  message: 'This Tournament has ended or been archived: nobody can be registered in it.',
} as const;

/** The Event's Tournament `tournamentId` as it is now; null when the Event has none of that id. */
export async function readTournamentToEnter(
  db: SupabaseClient,
  eventId: string,
  tournamentId: string,
): Promise<TournamentToEnter | null> {
  const { data, error } = await db
    .from('tournaments')
    .select('id, name, status, entrant_kind')
    .eq('id', tournamentId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) return null;
  const { entrant_kind, ...row } = data as {
    id: string;
    name: string;
    status: string;
    entrant_kind: unknown;
  };
  return { ...row, entrantKind: storedKind(entrant_kind) };
}

/** How somebody entered in a Tournament stands there: the status of their Registration. */
export type Standing = Exclude<DraftSkipReason, 'already_on_roster' | 'repeated_in_list'>;

/** An entry of the Tournament, whatever its status. */
type TournamentEntry = {
  id: string;
  person_id: string;
  status: Standing;
  seed: number | null;
};

/** Every entry of the Tournament, the waiting list and the withdrawn too. */
const entriesIn = (db: SupabaseClient, tournamentId: string): Promise<TournamentEntry[]> =>
  readEveryRowOfListOrFault<TournamentEntry>('the read of registrations', [tournamentId], (piece) =>
    db.from('registrations').select('id, person_id, status, seed').in('tournament_id', piece),
  );

/** How each person entered in the Tournament stands there, by the person's id. */
const standingsOf = (entries: readonly TournamentEntry[]): Map<string, Standing> =>
  new Map(entries.map(({ person_id, status }) => [person_id, status]));

/** The seeds of the people who are in the Tournament, or wait for a place there. */
const seedsOf = (entries: readonly TournamentEntry[]): Set<number> =>
  new Set(
    entries.flatMap(({ status, seed }) =>
      seed === null || status === 'withdrawn' || status === 'disqualified' ? [] : [seed],
    ),
  );

/** Is somebody seated in a Pool of the Tournament? Then whoever is entered now is in none. */
async function poolsAreMade(db: SupabaseClient, tournamentId: string): Promise<boolean> {
  const { data, error } = await db
    .from('pool_members')
    .select('id, pools!inner(phases!inner(tournament_id))')
    .eq('pools.phases.tournament_id', tournamentId)
    .limit(1);
  if (error) throw databaseFailed('the read of pool_members', error);
  return (data ?? []).length > 0;
}

/** Is the bracket of the Tournament drawn? Its draw makes its phase: whoever is entered now is in none. */
async function bracketIsDrawn(db: SupabaseClient, tournamentId: string): Promise<boolean> {
  const { data, error } = await db
    .from('phases')
    .select('id')
    .eq('tournament_id', tournamentId)
    .in('type', ELIMINATION_PHASES)
    .limit(1);
  if (error) throw databaseFailed('the read of phases', error);
  return (data ?? []).length > 0;
}

/** What is made already in a Tournament, and so without whoever is entered now. */
interface Drawn {
  poolsMade: boolean;
  bracketMade: boolean;
}

/** The Tournament as an entry finds it: who is in it, the places left (null: no cap), what is made. */
export interface EntryGround extends Drawn {
  standings: ReadonlyMap<string, Standing>;
  seeds: ReadonlySet<number>;
  places: TournamentPlaces | null;
}

export async function readEntryGround(
  db: SupabaseClient,
  tournamentId: string,
): Promise<EntryGround> {
  const [entries, places, poolsMade, bracketMade] = await Promise.all([
    entriesIn(db, tournamentId),
    placesOf(db, tournamentId),
    poolsAreMade(db, tournamentId),
    bracketIsDrawn(db, tournamentId),
  ]);
  const standings = standingsOf(entries);
  return { standings, seeds: seedsOf(entries), places, poolsMade, bracketMade };
}

/** The `register` action into `tournament`, as its ground was read. */
export function registerAction(
  tournament: TournamentToEnter,
  entrants: readonly Entrant[],
  skipped: readonly DraftSkip[],
  { seeds, places, poolsMade, bracketMade }: EntryGround,
): Action {
  return {
    kind: 'register',
    tournamentId: tournament.id,
    name: tournament.name,
    entrants: entrants.map((entrant) =>
      entrant.seed !== undefined && seeds.has(entrant.seed)
        ? { ...entrant, seedTaken: true }
        : entrant,
    ),
    skipped,
    placesLeft: places?.left ?? null,
    poolsMade,
    bracketMade,
  };
}

const isRecord = (value: unknown): value is Action =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A list's entries, whatever the stored action holds. */
const recordsIn = (value: unknown): Action[] =>
  Array.isArray(value) ? (value as unknown[]).filter(isRecord) : [];

/** The people a checked `register` action enters, in its order. */
const entrantsOf = (action: Action) => action['entrants'] as unknown as Entrant[];

const isSeed = (seed: unknown): seed is number => Number.isInteger(seed) && Number(seed) >= 1;

/** What is wrong with a list of seeds: one under 1, and each one given to several people. */
export function seedFaults(seeds: readonly unknown[]): string[] {
  const given = seeds.filter((seed) => seed !== undefined);
  const twice = new Set(given.filter((seed, index) => given.indexOf(seed) !== index));
  return [
    ...(given.every(isSeed) ? [] : ['A seed is a whole number, 1 or more']),
    ...[...twice].filter(isSeed).map((seed) => `Seed ${seed} is given to more than one person`),
  ];
}

/** The people of the draft, by their place in the list: their names are never quoted here. */
function entrantFaults(entrants: readonly unknown[]): string[] {
  const faults = entrants.flatMap((entrant, index) => {
    const { personId, name, club } = isRecord(entrant) ? entrant : {};
    const where = `Person ${index + 1}`;
    return [
      ...(isUuidShape(personId) ? [] : [`${where} is nobody of the Event`]),
      ...(typeof name === 'string' && shownName(name) ? [] : [`${where} has no name to show`]),
      ...(club === undefined || club === null || shownName(club)
        ? []
        : [`${where} has a club that cannot be shown`]),
    ];
  });
  const people = recordsIn(entrants);
  const once = new Set(people.map((entrant) => entrant['personId'])).size === people.length;
  return [
    ...faults,
    ...(once ? [] : ['Nobody is registered twice in one draft']),
    ...seedFaults(people.map((entrant) => entrant['seed'])),
  ];
}

/** The Tournament it names (its id is checked by `checkIds`), its name then, and the people. */
function registerFaults(action: Action): string[] {
  const { tournamentId, name, entrants } = action;
  const faults: string[] = [];
  if (typeof tournamentId !== 'string') faults.push('A registrations draft names its Tournament');
  if (typeof name !== 'string' || name === '') {
    faults.push('A registrations draft must hold the name the Tournament had when it was made');
  }
  if (!Array.isArray(entrants) || entrants.length === 0) {
    return [...faults, 'A registrations draft registers somebody'];
  }
  if (entrants.length > MAX_ENTRANTS_PER_DRAFT) {
    return [...faults, `At most ${MAX_ENTRANTS_PER_DRAFT} people in one draft`];
  }
  return [...faults, ...entrantFaults(entrants)];
}

/** Is everybody of the list still on the Event, under the name, and the club if any, the draft shows? */
async function peopleAsShown(
  db: SupabaseClient,
  eventId: string,
  entrants: readonly Entrant[],
): Promise<boolean> {
  const roster = new Map((await readEventPeople(db, eventId)).map((one) => [one.id, one]));
  return entrants.every(({ personId, name, club }) => {
    const person = roster.get(personId);
    if (!person || eventPersonName(person) !== name) return false;
    return club === undefined || clubShown(person) === club;
  });
}

/** The refusal of a draft that enters more people than there are places now. */
const tooFewPlaces = (left: number, people: number) => ({
  code: 'tournament_full',
  message:
    `This Tournament has too few places left for this draft: ${left} left, ${people} to register. ` +
    'Ask for a new draft with fewer people, or once there are more places.',
});

/**
 * Why a checked draft does not fit the Tournament and the roster as they are now (the file's header),
 * or null. A team Tournament takes no Registration, and the draft was made of an individual one: not
 * as shown.
 */
async function registerMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
): Promise<RowMisfit | null> {
  const now = await readTournamentToEnter(db, eventId, String(action['tournamentId']));
  if (!now || now.name !== action['name'] || now.entrantKind === 'team') return { changed: true };
  if (isOver(now.status)) return { conflict: { ...TOURNAMENT_OVER } };
  const entrants = entrantsOf(action);
  if (!(await peopleAsShown(db, eventId, entrants))) return { changed: true };
  const { standings, places, ...drawn } = await readEntryGround(db, now.id);
  if (drawn.poolsMade && action['poolsMade'] !== true) return { changed: true };
  if (drawn.bracketMade && action['bracketMade'] !== true) return { changed: true };
  const toEnter = entrants.filter(({ personId }) => !standings.has(personId)).length;
  if (places && places.left < toEnter) return { conflict: tooFewPlaces(places.left, toEnter) };
  return null;
}

/** The owner's 409 of a Tournament with no place left: it has a `reason`, and no message. */
const isFull = (cause: unknown): boolean =>
  cause instanceof ConflictException &&
  (cause.getResponse() as { reason?: unknown }).reason === 'tournament_full';

/**
 * Apply's writes, through the owner, one by one in the order given. Nothing thrown leaves the loop
 * (review M6): whatever stops one person, a 404 or a database fault too, is logged by their place and
 * never their name, and reported by name, and the next one goes on. The races: the last place taken
 * between Apply's check and one's turn is the owner's 409 (`noPlace`); somebody entered by hand in
 * between is its 400, "not saved", and a new draft says how they stand.
 */
async function registerAll(
  { registrations }: RowOwners,
  db: SupabaseClient,
  action: Action,
): Promise<DraftReport> {
  const tournamentId = String(action['tournamentId']);
  const standings = standingsOf(await entriesIn(db, tournamentId));
  const report = { done: [], skipped: [], notSaved: [] } as DraftReport;
  const noPlace: ReportedPerson[] = [];
  const unmatchable: ReportedPerson[] = [];
  for (const [index, { personId, seed, ...shown }] of entrantsOf(action).entries()) {
    const reason = standings.get(personId);
    if (reason) {
      report.skipped.push(skipOf(shown, reason));
      continue;
    }
    const who = reported(shown);
    try {
      const entry = await registrations.create(tournamentId, { personId, seed });
      report.done.push(who);
      if (entry.mintedIdentity === 'unmatchable') unmatchable.push(who);
    } catch (cause) {
      logger.warn(`person ${index + 1} of the list not registered: ${logReason(cause)}`);
      (isFull(cause) ? noPlace : report.notSaved).push(who);
    }
  }
  return {
    ...report,
    ...(noPlace.length > 0 ? { noPlace } : {}),
    ...(unmatchable.length > 0 ? { unmatchable } : {}),
  };
}

export const REGISTER: RowKind = {
  faults: registerFaults,
  misfit: registerMisfit,
  apply: (owners, _eventId, _actorUserId, action, db) => registerAll(owners, db, action),
};

/** A `register` action in words, as the draft stored it. */
export function readableRegister(action: Action): ReadableDraftAction {
  const { placesLeft } = action;
  return {
    kind: 'register',
    tournament: shownName(action['name']) ?? undefined,
    entrants: recordsIn(action['entrants']).map((entrant) => ({
      ...readablePerson(entrant),
      ...(isSeed(entrant['seed']) ? { seed: entrant['seed'] } : {}),
      ...(entrant['seedTaken'] === true ? { seedTaken: true as const } : {}),
    })),
    skipped: recordsIn(action['skipped']).map((skip) => ({
      ...readablePerson(skip),
      reason: skip['reason'] as DraftSkipReason,
    })),
    placesLeft: typeof placesLeft === 'number' ? placesLeft : null,
    poolsMade: action['poolsMade'] === true,
    bracketMade: action['bracketMade'] === true,
  };
}
