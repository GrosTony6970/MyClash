/**
 * referee-roster-action.ts — `update_referees`, Claude's draft of the Event's referee list (slice S8;
 * rulings 1049, 1050, 1063). Marie says "Paul, Anna and Léo referee; Paul is director; Léo only on
 * Saturday, until 16:00; take Marc off". The draft holds, by name, who comes onto the list, the roles each
 * of them gets, their days before and after, and who goes with how many assignments. A rating is never
 * read, said or set. Its entry is plugged into `ROW_KINDS`.
 *
 * Each rule is its owner's: who may leave the list (`checkRemoveReferee`), the dates of the Event
 * (`planAvailability`), the roles the Event shows (`listEventSkills`) and how many one person may have
 * (`MAX_ROLES`), the assignments the new days leave outside (`dutiesOutsideDays`). One builder asks them,
 * for the tool and for Apply (`rosterAction`), and the two actions are compared whole (`sameAction`):
 * somebody put on the list by hand since, a role given, a duty more, and the yes refuses as "not as
 * shown". Whoever cannot leave the list any more refuses in words of our own, with their names.
 */
import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { DraftReport } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logReason } from '../../common/log-reason';
import { personWords, shownName, shownOf, type ShownPerson } from '../persons/person-by-name';
import { MAX_ROLES } from '../referees/qualifications.service';
import { planAvailability, type AvailabilityDay } from '../referees/referee-availability';
import { reported, skipOf } from './draft-report';
import { sameAction } from './pool-round-action';
import {
  rosterFaults,
  type DaysAsked,
  type RosterChange as Change,
  type RosterDraft,
} from './referee-roster-draft';
import { readRosterGround, type RosterGround } from './referee-roster-ground';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';

type Action = Record<string, unknown>;

const logger = new Logger('RefereeRosterDraft');

/** What the organiser asked for one person, by their profile and the ids of the roles. */
export interface RosterAsk {
  personId: string;
  takeOff: boolean;
  roles: string[];
  /** Null: their days are not asked about. */
  days: DaysAsked | null;
}

/** A reason why the draft cannot be made; `code` when Apply says it in its own words too. */
export interface RosterRefusal {
  code?: StaysCode;
  message: string;
}

type Named = ShownPerson & { personId: string };
interface Ask {
  db: SupabaseClient;
  owners: Pick<RowOwners, 'qualifications' | 'refereeBoard'>;
  eventId: string;
  actorUserId: string;
}

/** Why somebody cannot leave the list, in words with their names, by the owner's code. */
const STAYS = {
  referee_has_refereed: (names: string) =>
    `They have refereed a bout that has started, so they stay on the referee list: ${names}. Take ` +
    'them off the bouts to come instead, on the Referees page of MyClash.',
  referee_board_locked: (names: string) =>
    `The referees are locked, and they have assignments: ${names}. Unlock the referees first, with ` +
    'draft_referee_unlock or in MyClash.',
} as const;
type StaysCode = keyof typeof STAYS;

/** Whoever leaves: how many assignments go with each, or why they stay, all said at once. */
async function offOf(
  { owners, eventId, actorUserId }: Ask,
  people: readonly Named[],
): Promise<{ off: RosterDraft['off']; refusals: RosterRefusal[] }> {
  const staying = new Map<StaysCode, Named[]>();
  const off: RosterDraft['off'] = [];
  for (const person of people) {
    try {
      const { duties } = await owners.qualifications.checkRemoveReferee(
        eventId,
        person.personId,
        actorUserId,
      );
      off.push({ ...person, duties });
    } catch (cause) {
      const code = String(
        cause instanceof ConflictException && (cause.getResponse() as { code?: unknown }).code,
      );
      if (!Object.hasOwn(STAYS, code)) throw cause;
      const own = code as StaysCode;
      staying.set(own, [...(staying.get(own) ?? []), person]);
    }
  }
  const refusals: RosterRefusal[] = [...staying].map(([code, who]) => ({
    code,
    message: STAYS[code](who.map((person) => personWords(person)).join(', ')),
  }));
  return { off, refusals };
}

/** The days a write would store for what is asked, by date as they are read back; or the owner's own
 *  refusal of a date. */
async function daysAfter(
  { db, eventId }: Ask,
  days: DaysAsked,
): Promise<AvailabilityDay[] | string> {
  try {
    const asked = days.map(({ date, fromMinute, toMinute }) =>
      fromMinute === undefined || toMinute === undefined
        ? { date }
        : { date, fromMinute, toMinute },
    );
    const stored = (await planAvailability(db, eventId, { days: asked })).days ?? [];
    return [...stored].sort((a, b) => (a.date < b.date ? -1 : 1));
  } catch (cause) {
    if (!(cause instanceof BadRequestException)) throw cause;
    return cause.message;
  }
}

/** What one person's change is, before the assignments outside their new days are counted. */
async function changeOf(
  ask: Ask,
  { listed, held, days, skills }: RosterGround,
  person: Named,
  asked: RosterAsk,
): Promise<{ change: Change | null } | { refusal: string }> {
  const has = held.get(person.personId) ?? [];
  const roles = asked.roles.filter((id) => !has.some((one) => one.id === id));
  if (has.length + roles.length > MAX_ROLES) {
    const names = has.map(({ name }) => shownName(name) ?? 'a role with no name').join(', ');
    return {
      refusal:
        `${personWords(person)} has ${has.length === 1 ? 'a role' : `${has.length} roles`} already ` +
        `(${names}), and one person has at most ${MAX_ROLES} at an Event. Take one off on the Referees ` +
        'page of MyClash first.',
    };
  }
  const before = days.get(person.personId) ?? [];
  const after = asked.days && (await daysAfter(ask, asked.days));
  if (typeof after === 'string') return { refusal: after };
  const added = !listed.has(person.personId);
  const movesDays = after !== null && !isDeepStrictEqual(before, after);
  if (!added && roles.length === 0 && !movesDays) return { change: null };
  return {
    change: {
      ...person,
      added,
      rolesHeld: added ? has.map(({ name }) => name) : [],
      roles: skills.filter(({ id }) => roles.includes(id)),
      days: movesDays ? { ask: asked.days!, before, after, dutiesOutside: 0 } : null,
    },
  };
}

/** The changes with the assignments each new set of days leaves outside. */
async function withDutiesOutside(
  { owners, eventId }: Ask,
  changes: readonly Change[],
): Promise<Change[]> {
  const asked = new Map(
    changes.flatMap(({ personId, days }) =>
      days && days.after.length > 0 ? [[personId, days.after as AvailabilityDay[]]] : [],
    ),
  );
  if (asked.size === 0) return [...changes];
  const outside = await owners.refereeBoard.dutiesOutsideDays(eventId, asked);
  return changes.map((change) =>
    change.days
      ? {
          ...change,
          days: { ...change.days, dutiesOutside: outside.get(change.personId) ?? 0 },
        }
      : change,
  );
}

/**
 * The `update_referees` action of what is asked, on the Event as it is now, or every reason why there is
 * none. `gone`: somebody is nobody of the Event any more, is not on the list they were to leave, or cannot
 * be shown.
 */
export async function rosterAction(
  ask: Ask,
  ground: RosterGround,
  asks: readonly RosterAsk[],
): Promise<{ action: Action } | { refusals: RosterRefusal[] } | { gone: true }> {
  const people = asks.map((asked) => {
    const person = shownOf(ground.roster, asked.personId);
    return person && (!asked.takeOff || ground.listed.has(asked.personId))
      ? { asked, person: { personId: asked.personId, ...person } }
      : null;
  });
  if (people.includes(null)) return { gone: true };
  const found = people.flatMap((one) => (one ? [one] : []));
  const leaving = found.filter(({ asked }) => asked.takeOff).map(({ person }) => person);
  const { off, refusals } = await offOf(ask, leaving);
  const changes: Change[] = [];
  const unchanged: RosterDraft['unchanged'] = [];
  for (const { asked, person } of found.filter((one) => !one.asked.takeOff)) {
    const one = await changeOf(ask, ground, person, asked);
    if ('refusal' in one) refusals.push({ message: one.refusal });
    else if (one.change) changes.push(one.change);
    else unchanged.push({ ...person, roles: asked.roles, days: asked.days });
  }
  if (refusals.length > 0) {
    // Several people given a day outside the Event: said once.
    return { refusals: [...new Map(refusals.map((one) => [one.message, one])).values()] };
  }
  return {
    action: {
      kind: 'update_referees',
      changes: await withDutiesOutside(ask, changes),
      off,
      unchanged,
    },
  };
}

/** What a stored draft asked, for the builder to ask it again. */
const asksOf = ({ changes, off, unchanged }: RosterDraft): RosterAsk[] => [
  ...changes.map(({ personId, roles, days }) => ({
    personId,
    takeOff: false,
    roles: roles.map(({ id }) => id),
    days: days?.ask ?? null,
  })),
  ...off.map(({ personId }) => ({ personId, takeOff: true, roles: [], days: null })),
  ...unchanged.map(({ personId, roles, days }) => ({ personId, takeOff: false, roles, days })),
];

async function rosterMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  owners: RowOwners,
  actorUserId: string,
): Promise<RowMisfit | null> {
  const ground = await readRosterGround(db, owners, eventId);
  const built = await rosterAction(
    { db, owners, eventId, actorUserId },
    ground,
    asksOf(action as RosterDraft),
  );
  if ('action' in built) return sameAction(action, built.action) ? null : { changed: true };
  const stays = 'refusals' in built ? built.refusals.find(({ code }) => code) : undefined;
  return stays?.code
    ? { conflict: { code: stays.code, message: stays.message } }
    : { changed: true };
}

/** The writes of one person, through the owner; nothing is written twice. */
async function writeChange(
  { qualifications }: RowOwners,
  eventId: string,
  actorUserId: string,
  { personId, added, roles, days }: Change,
): Promise<void> {
  if (added) await qualifications.ensureEventReferee(eventId, personId, actorUserId);
  for (const { id } of roles) await qualifications.upsert(eventId, personId, id, null);
  if (!days) return;
  const ask = days.ask.map(({ date, fromMinute, toMinute }) =>
    fromMinute === undefined || toMinute === undefined ? { date } : { date, fromMinute, toMinute },
  );
  await qualifications.updateAvailability(eventId, personId, { days: ask }, actorUserId);
}

/**
 * Apply's writes, person by person, first whoever leaves. Nothing thrown leaves the loop, as the
 * Registrations' (review M6): whatever stops one person is logged by their place and never their name, and
 * reported by name, and the next one goes on. `notSaved` may have been written in part (on the list, and
 * without a role): the report's words send the organiser to the page. A role given has no rating, one that
 * was taken away and comes back too: the write gives none. The race, named: a role given by hand in the
 * instant since the last check loses its rating the same way.
 */
async function writeRoster(
  owners: RowOwners,
  eventId: string,
  actorUserId: string,
  { off, changes, unchanged }: RosterDraft,
): Promise<DraftReport> {
  const writes = [
    ...off.map((person) => ({
      person,
      write: () => owners.qualifications.removeEventReferee(eventId, person.personId, actorUserId),
    })),
    ...changes.map((person) => ({
      person,
      write: () => writeChange(owners, eventId, actorUserId, person),
    })),
  ];
  const report: DraftReport = {
    done: [],
    skipped: unchanged.map((person) => skipOf(namedOnly(person), 'already_as_asked')),
    notSaved: [],
  };
  for (const [index, { person, write }] of writes.entries()) {
    try {
      await write();
      report.done.push(reported(namedOnly(person)));
    } catch (cause) {
      logger.warn(`person ${index + 1} of the referee list draft not saved: ${logReason(cause)}`);
      report.notSaved.push(reported(namedOnly(person)));
    }
  }
  return report;
}

const namedOnly = ({ name, club }: { name: string; club?: string | null | undefined }) =>
  club === undefined ? { name } : { name, club };

export const UPDATE_REFEREES: RowKind = {
  faults: rosterFaults,
  misfit: rosterMisfit,
  apply: (owners, eventId, actorUserId, action) =>
    writeRoster(owners, eventId, actorUserId, action as RosterDraft),
};
