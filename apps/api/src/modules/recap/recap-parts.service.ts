import { Injectable } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPublicEvent } from '../../common/auth/event-read-gate';
import { KeptAnswers } from '../../common/kept-answers';
import { SupabaseService } from '../supabase/supabase.service';
import {
  isReady,
  partKey,
  partOf,
  type PersonRows,
  type RecapPart,
  type RecapPerson,
} from './recap-parts';
import { readPeopleOfEvent, readPeopleOfUser } from './recap-people';
import {
  CREW_BOUT_SELECT,
  groupedBy,
  idsOf,
  readCrewBouts,
  readEntries,
  readEvents,
  readSeats,
  readTaught,
  readTeams,
  TEAM_BOUT_SELECT,
} from './recap-reads';

/** One Event of an account's list: `ended` when it is completed or archived, so that its parts stand still. */
export interface AskedEvent {
  id: string;
  ended: boolean;
}

const ONE_MINUTE = 60_000;
const TEN_MINUTES = 10 * ONE_MINUTE;
/** A part is six booleans: this many are about a megabyte. */
const MOST = 5_000;

type Fights = Pick<PersonRows, 'entries' | 'teams'>;
type Others = Omit<PersonRows, 'event' | keyof Fights>;
const NO_OTHERS: Others = { crewBouts: [], seats: [], tickedByHand: new Set(), taught: [] };

/** What all these people fight in, in one round of reads, then each one's own. */
async function readFights(
  db: SupabaseClient,
  people: readonly RecapPerson[],
): Promise<(person: RecapPerson) => Fights> {
  const personIds = idsOf(people.map(({ personId }) => personId));
  const [entries, teams] = await Promise.all([
    readEntries(db, personIds),
    readTeams(db, personIds, TEAM_BOUT_SELECT),
  ]);
  const entriesOf = groupedBy(entries, ({ entry }) => entry.person_id);
  const teamsOf = groupedBy(teams, ({ personId }) => personId);
  return ({ personId }) => ({
    entries: entriesOf.get(personId ?? '') ?? [],
    teams: teamsOf.get(personId ?? '') ?? [],
  });
}

/** Their duties and their Workshops, read and answered alike. */
async function readOthers(
  db: SupabaseClient,
  people: readonly RecapPerson[],
): Promise<(person: RecapPerson) => Others> {
  const [crew, { seats, tickedByHand }, taught] = await Promise.all([
    readCrewBouts(db, people, CREW_BOUT_SELECT),
    readSeats(db, idsOf(people.map(({ personId }) => personId))),
    readTaught(db, idsOf(people.map(({ globalPersonId }) => globalPersonId))),
  ]);
  const seatsOf = groupedBy(seats, (seat) => seat.user_id);
  // A roster row is of one Event. A profile is of them all, so its rows are told apart by the Event.
  const at = (profileId: string | null, eventId?: string) => `${profileId}:${eventId}`;
  const crewOf = groupedBy(crew, ({ bout, personId }) =>
    at(personId, bout.phases?.tournaments?.events?.id),
  );
  const taughtOf = groupedBy(taught, (row) => at(row.global_person_id, row.workshops?.events?.id));
  return ({ eventId, personId, globalPersonId }) => ({
    crewBouts: (crewOf.get(at(globalPersonId, eventId)) ?? []).map(({ bout }) => bout),
    seats: seatsOf.get(personId ?? '') ?? [],
    tickedByHand,
    taught: taughtOf.get(at(globalPersonId, eventId)) ?? [],
  });
}

/**
 * "What did this person do at the Event, and is it over?" (rulings 1911, 1912): the one owner of the question.
 * The tab, the recap page and the Monday message ask it, so that the message never opens an empty page. It
 * reads no ranking. A failed read throws: it is never "nothing done".
 */
@Injectable()
export class RecapPartsService {
  /** By account and Event, in the memory of this process: a recap that is there changes only by a correction. */
  private readonly readyOfEnded = new KeptAnswers<RecapPart | undefined>(TEN_MINUTES, MOST);
  /**
   * The tab may show a minute late, so that the list costs its reads once a minute on the day of the Event. After
   * the Event too when there is no recap: somebody can still claim the profile that refereed there.
   */
  private readonly ofAMinute = new KeptAnswers<RecapPart | undefined>(ONE_MINUTE, MOST);

  // A value import, not `import type`: Nest needs the runtime class for DI metadata.
  constructor(private readonly supabase: SupabaseService) {}

  /** By `partKey`, each part whole. An unknown Event, a draft or a test Event has no part. */
  partsOf(people: readonly RecapPerson[], now: Date): Promise<Map<string, RecapPart>> {
    return this.partsAmong(people, now, () => true);
  }

  /**
   * `goOn` is asked of a part made of the entries and the teams alone. More rows never make an unfinished part
   * over, so a caller that only wants the parts that are over stops there, and that person is left out.
   */
  private async partsAmong(
    people: readonly RecapPerson[],
    now: Date,
    goOn: (ofFights: RecapPart) => boolean,
  ): Promise<Map<string, RecapPart>> {
    const db = this.supabase.service;
    const events = new Map(
      (await readEvents(db, idsOf(people.map(({ eventId }) => eventId))))
        .filter(isPublicEvent)
        .map((event) => [event.id, event]),
    );
    const known = people.filter(({ eventId }) => events.has(eventId));
    const fightsOf = await readFights(db, known);
    const partWith = (person: RecapPerson, others: Others) =>
      partOf({ event: events.get(person.eventId)!, ...fightsOf(person), ...others }, now);
    const wanted = known.filter((person) => goOn(partWith(person, NO_OTHERS)));
    const othersOf = await readOthers(db, wanted);
    return new Map(wanted.map((person) => [partKey(person), partWith(person, othersOf(person))]));
  }

  /**
   * The parts of one account at its Events, by Event id, for the list that every page of the personal space
   * reads: all that is not kept is read together. A part is kept ten minutes when its Event has ended and its
   * recap is ready, else one. An Event where a Tournament still holds the person back is not in the answer:
   * there is no recap, and the duties and the Workshops are not read to say so.
   */
  async partsOfUser(
    userId: string,
    events: readonly AskedEvent[],
    now: Date,
  ): Promise<Map<string, RecapPart>> {
    const toRead: string[] = [];
    // It runs once the loop below has asked for every Event, so one round of reads serves them all.
    const read = Promise.resolve().then(async () =>
      this.partsAmong(await this.peopleOfUser(userId, toRead), now, ({ over }) => over),
    );
    const readOne = (eventId: string) => {
      toRead.push(eventId);
      return read.then((parts) => parts.get(partKey({ eventId, userId })));
    };
    const answers = events.map(async ({ id, ended }) => {
      // `ended` too: an Event that ends is read at once, whatever the minute before it holds.
      const key = JSON.stringify([userId, id, ended]);
      const ask = () => this.ofAMinute.ask(key, () => readOne(id));
      return [id, await (ended ? this.readyOfEnded.ask(key, ask, isReady) : ask())] as const;
    });
    const parts = new Map<string, RecapPart>();
    for (const [id, part] of await Promise.all(answers)) if (part) parts.set(id, part);
    return parts;
  }

  /** What this account is at each of these Events. */
  peopleOfUser(userId: string, eventIds: readonly string[]): Promise<RecapPerson[]> {
    return readPeopleOfUser(this.supabase.service, userId, eventIds);
  }

  /** Every account that may have a part in one Event, each once. */
  peopleOfEvent(eventId: string): Promise<RecapPerson[]> {
    return readPeopleOfEvent(this.supabase.service, eventId);
  }
}
