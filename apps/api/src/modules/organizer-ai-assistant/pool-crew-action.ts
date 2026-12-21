/**
 * pool-crew-action.ts — `set_pool_crew`, Claude's draft of the referees of one Pool (slice S8; rulings
 * 1049, 1050, 1063). Marie says "Marc is director of Pool 3, and Anna takes the table". The draft holds,
 * place by place and by name, who comes, who goes and from how many bouts, the bouts somebody is left out
 * of because they fight there and who keeps those, the bouts where nobody is left, and each reason why the
 * checker would rather not. Its entry is plugged into `ROW_KINDS`.
 *
 * The referee board decides (`checkPoolCrew`, `setPoolRole`; ADR-016): an Impossible place refuses at the
 * tool in the checker's words, and at Apply; a Discouraged one is in the words, and the yes goes over
 * exactly those reasons. The places are judged as they are written, each on the Pool as the ones before it
 * leave it. One builder asks the board, for the tool and for Apply (`crewAction`), and the two actions are
 * compared whole (`sameAction`): a referee, a bout or a reason that moved, and the yes refuses as "not as
 * shown". Named, as §28.5c: a reason that appears between the last check and the write of a place that has
 * others already is accepted unseen. So is another holder: the write takes off whoever has the place then
 * (`wholePlace` reads them again), so Eve, put there in that instant in place of Paul, goes unsaid.
 */
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import type { DraftReport, ReportedPlace } from '@myclash/types';
import { createTranslator, messages } from '@myclash/i18n';
import { refereeReasonsText } from '@myclash/rulesets/scheduling/referee-reason-text';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { isOver } from '../../common/live-status';
import { logReason } from '../../common/log-reason';
import { personWords, shownName, shownOf } from '../persons/person-by-name';
import type { RefereeSkill } from '../referees/event-skills';
import type { PlaceCheck, PoolCrewCheck } from '../referees/pool-crew-check';
import { readablePerson } from './draft-report';
import { EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import { crewFaults, type CrewDraft, type CrewPerson, type CrewPlace } from './pool-crew-draft';
import { sameAction } from './pool-round-action';
import { readMatches } from './readable-draft-reads';
import { readRosterGround, type RosterGround } from './referee-roster-ground';
import { readTournamentToEnter } from './registrations-add-action';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';

type Action = Record<string, unknown>;

const logger = new Logger('PoolCrewDraft');
const english = createTranslator(messages.en);

/** What the organiser asked: the Pool, and who takes each place by its role; null clears it. */
export interface CrewAsk {
  tournamentId: string;
  poolId: string;
  places: { role: RefereeSkill; personId: string | null }[];
}

/** A reason why the draft cannot be made; `code` when Apply says it in its own words too. */
export interface CrewRefusal {
  code?: 'referee_board_locked';
  message: string;
}

/** Nothing is written while the referees are locked (ADR-019): they were told. */
export const LOCKED: CrewRefusal = {
  code: 'referee_board_locked',
  message:
    'Referee assignments are locked at this Event. Unlock them first, with draft_referee_unlock or in MyClash.',
};

/** The Tournament's Pool as it is now; null when it has none of that id. */
async function readPool(db: SupabaseClient, tournamentId: string, poolId: string) {
  const { data, error } = await db
    .from('pools')
    .select('id, name, phases!inner(tournament_id)')
    .eq('id', poolId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of pools', error);
  const pool = data as unknown as { name: string; phases: { tournament_id: string } } | null;
  return pool?.phases.tournament_id === tournamentId ? pool.name : null;
}

/** Somebody by their profile, as the words show them; no name when it cannot be shown. */
export const refereeShown = ({ roster }: RosterGround, personId: string): CrewPerson => ({
  personId,
  ...(shownOf(roster, personId) ?? {}),
});

/** A place by the roles it takes: "Déclarant or Assesseur". */
export const placeWords = (roles: readonly string[], nameOf: ReadonlyMap<string, string>): string =>
  roles
    .map((id) => shownName(nameOf.get(id) ?? ''))
    .filter((name) => name !== null)
    .join(' or ');

/** One place that changes, its bouts by their codes. */
function placeOf(
  ground: RosterGround,
  codeOf: (matchId: string) => string,
  role: RefereeSkill,
  check: PlaceCheck,
): CrewPlace {
  return {
    role,
    referee: check.personId === null ? null : refereeShown(ground, check.personId),
    leaving: check.leaving.map(({ personId, bouts }) => ({
      ...refereeShown(ground, personId),
      bouts,
    })),
    own: check.own.map(({ matchId, keeps }) => ({
      bout: codeOf(matchId),
      keeps: keeps.map((id) => refereeShown(ground, id)),
    })),
    nobodyOn: check.nobodyOn.map(codeOf),
    warnings: (check.verdict?.reasons ?? [])
      .filter(({ level }) => level === 'discouraged')
      .map(({ code, against }) => ({ code, label: against?.label ?? '' })),
  };
}

/** Why the board would not write this crew, all at once; none when it would. */
function refusalsOf(
  { ground, pool, places }: { ground: RosterGround; pool: string; places: CrewAsk['places'] },
  check: PoolCrewCheck,
): CrewRefusal[] {
  if (check.locked) return [LOCKED];
  const where = shownName(pool) ?? 'This Pool';
  if (check.started) {
    return [
      {
        message: `${where} has started: its referees change bout by bout, on the Pools page of MyClash.`,
      },
    ];
  }
  if (check.sharesARole) {
    return [
      {
        message:
          `Two places of ${where} take the same role, so which one is meant cannot be said here. ` +
          'Set its referees on the Referees page of MyClash.',
      },
    ];
  }
  if (check.onePlace.length > 0) {
    // Written one after the other, the second would take the first one's referee off.
    const nameOf = new Map(places.map(({ role }) => [role.id, role.name]));
    return check.onePlace.map((roles) => ({
      message: `One place of ${where} takes ${placeWords(roles, nameOf)}: give one of them.`,
    }));
  }
  return check.places.flatMap(({ verdict, personId, unchanged }, index) => {
    // A place that is so already is not written: what the board says of it is the board's to show.
    if (unchanged || verdict?.level !== 'impossible' || personId === null) return [];
    const { name = 'This referee', club } = refereeShown(ground, personId);
    const who = personWords(club === undefined ? { name } : { name, club });
    const why = refereeReasonsText(
      english,
      verdict.reasons
        .filter(({ level }) => level === 'impossible')
        // What it is against is a name somebody wrote: a Tournament's, a Workshop's.
        .map((one) => ({
          ...one,
          against: one.against && { ...one.against, label: shownName(one.against.label) ?? '' },
        })),
    );
    return [{ message: `${who} cannot take ${places[index]!.role.name} in ${where}: ${why}.` }];
  });
}

/** Somebody off the list or without the role, or the Pool gone or without that place since it was read. */
const isRefusalOfBoard = (cause: unknown): boolean =>
  [BadRequestException, NotFoundException, ConflictException].some((one) => cause instanceof one);

interface Ask {
  db: SupabaseClient;
  owners: Pick<RowOwners, 'refereeBoard'>;
  eventId: string;
}

/**
 * The `set_pool_crew` action of what is asked, on the Event as it is now, or every reason why there is
 * none. `gone`: the Tournament or its Pool is not there any more, or is over; a referee has left the
 * list, or lost the role; or a place was taken out in Staffing.
 */
export async function crewAction(
  { db, owners, eventId }: Ask,
  ground: RosterGround,
  asked: CrewAsk,
): Promise<{ action: Action } | { refusals: CrewRefusal[] } | { gone: true }> {
  const { tournamentId, poolId, places } = asked;
  const tournament = await readTournamentToEnter(db, eventId, tournamentId);
  const pool = tournament && (await readPool(db, tournamentId, poolId));
  if (!tournament || !pool || isOver(tournament.status)) return { gone: true };
  let check: PoolCrewCheck;
  try {
    const ids = places.map(({ role, personId }) => ({ role: role.id, personId }));
    check = await owners.refereeBoard.checkPoolCrew(eventId, poolId, ids);
  } catch (cause) {
    if (isRefusalOfBoard(cause)) return { gone: true };
    throw cause;
  }
  const refusals = refusalsOf({ ground, pool, places }, check);
  if (refusals.length > 0) return { refusals };
  const said = check.places.flatMap(({ own, nobodyOn }) => [
    ...own.map(({ matchId }) => matchId),
    ...nobodyOn,
  ]);
  const bouts = await readMatches(db, eventId, [...new Set(said)]);
  const codeOf = (matchId: string) => bouts.get(matchId)?.code ?? '';
  const pairs = check.places.map((place, index) => ({ place, role: places[index]!.role }));
  return {
    action: {
      kind: 'set_pool_crew',
      tournamentId,
      name: tournament.name,
      poolId,
      pool,
      bouts: check.bouts,
      places: pairs
        .filter(({ place }) => !place.unchanged)
        .map(({ place, role }) => placeOf(ground, codeOf, role, place)),
      unchanged: pairs
        .filter(({ place }) => place.unchanged)
        .map(({ place, role }) => ({
          role,
          referee: place.personId === null ? null : refereeShown(ground, place.personId),
        })),
      uncheckedFighters: check.uncheckedFighters,
    },
  };
}

/**
 * What a stored draft asked. The places that were so already come last: they write nothing, so they leave
 * the Pool as it was for the others.
 */
const askOf = ({ tournamentId, poolId, places, unchanged }: CrewDraft): CrewAsk => ({
  tournamentId,
  poolId,
  places: [...places, ...unchanged].map(({ role, referee }) => ({
    role,
    personId: referee?.personId ?? null,
  })),
});

async function crewMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  owners: RowOwners,
): Promise<RowMisfit | null> {
  const ground = await readRosterGround(db, owners, eventId);
  const built = await crewAction({ db, owners, eventId }, ground, askOf(action as CrewDraft));
  if ('action' in built) return sameAction(action, built.action) ? null : { changed: true };
  const locked = 'refusals' in built ? built.refusals.find(({ code }) => code) : undefined;
  return locked?.code
    ? { conflict: { code: locked.code, message: locked.message } }
    : { changed: true };
}

/** The board's refusals of a first place that pass as they are: they say that nothing was written. */
const PASSES = new Set(['referee_board_locked', 'referee_pool_changed']);

/** Why the first place was not written: nothing was, so the draft refuses whole. */
function firstRefusal(cause: unknown): unknown {
  if (cause instanceof ConflictException) {
    const { code } = cause.getResponse() as { code?: unknown };
    return PASSES.has(String(code)) ? cause : eventChanged(EVENT_CHANGED_IN_APPLY);
  }
  return cause instanceof BadRequestException ? eventChanged(EVENT_CHANGED_IN_APPLY) : cause;
}

const placeReported = ({ role, referee }: CrewPlace): ReportedPlace => ({
  role: shownName(role.name) ?? undefined,
  referee: referee && readablePerson(referee),
});

/**
 * Apply's writes, place by place, through the board. Only the reasons the draft shows are gone over: a
 * place that had none refuses at a new one. The race: a referee or a bout that moves between two places.
 * When the first is refused nothing was written, and the draft is. When a later one is, those before it
 * stand, and those after it were judged with it in place: the writes stop, and the report says which
 * places stand and which do not.
 */
async function writeCrew(
  { refereeBoard }: RowOwners,
  eventId: string,
  { poolId, places }: CrewDraft,
): Promise<DraftReport> {
  const crew = { set: [] as ReportedPlace[], notSet: [] as ReportedPlace[] };
  for (const [index, place] of places.entries()) {
    try {
      await refereeBoard.setPoolRole(eventId, {
        poolId,
        role: place.role.id,
        personId: place.referee?.personId ?? null,
        confirm: place.warnings.length > 0,
        wholePlace: true,
      });
      crew.set.push(placeReported(place));
    } catch (cause) {
      if (index === 0) throw firstRefusal(cause);
      logger.warn(`place ${index + 1} of the Pool referees draft not set: ${logReason(cause)}`);
      crew.notSet.push(...places.slice(index).map(placeReported));
      break;
    }
  }
  return { done: [], skipped: [], notSaved: [], crew };
}

export const SET_POOL_CREW: RowKind = {
  faults: crewFaults,
  misfit: (db, eventId, action, owners) => crewMisfit(db, eventId, action, owners),
  apply: (owners, eventId, _actorUserId, action) => writeCrew(owners, eventId, action as CrewDraft),
};
