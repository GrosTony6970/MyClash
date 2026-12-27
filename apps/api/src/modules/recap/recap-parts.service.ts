import { Injectable } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPublicEvent } from '../../common/auth/event-read-gate';
import { KeptAnswers } from '../presentation/kept-answers';
import { SupabaseService } from '../supabase/supabase.service';
import { partKey, partOf, type PersonRows, type RecapPart, type RecapPerson } from './recap-parts';
import { readPeopleOfEvent, readPeopleOfUser } from './recap-people';
import {
  groupedBy,
  idsOf,
  readCrewBouts,
  readEntries,
  readEvents,
  readSeats,
  readTaught,
  readTeams,
} from './recap-reads';

/** One Event of an account's list: `ended` when it is completed or archived, so that its parts stand still. */
export interface AskedEvent {
  id: string;
  ended: boolean;
}

const TEN_MINUTES = 10 * 60_000;
/** A part is six booleans: this many are about a megabyte. */
const MOST = 5_000;

/** The rows of all these people in one round of reads, then each one's own. */
async function readRows(
  db: SupabaseClient,
  people: readonly RecapPerson[],
): Promise<(person: RecapPerson) => Omit<PersonRows, 'event'>> {
  const personIds = idsOf(people.map(({ personId }) => personId));
  const [entries, teams, crew, { seats, tickedByHand }, taught] = await Promise.all([
    readEntries(db, personIds),
    readTeams(db, personIds),
    readCrewBouts(db, people),
    readSeats(db, personIds),
    readTaught(db, idsOf(people.map(({ globalPersonId }) => globalPersonId))),
  ]);
  // A roster row is of one Event. A profile is of them all, so its rows are told apart by the Event.
  const entriesOf = groupedBy(entries, ({ entry }) => entry.person_id);
  const teamsOf = groupedBy(teams, ({ personId }) => personId);
  const seatsOf = groupedBy(seats, (seat) => seat.user_id);
  const at = (profileId: string | null, eventId?: string) => `${profileId}:${eventId}`;
  const crewOf = groupedBy(crew, ({ bout, personId }) =>
    at(personId, bout.phases?.tournaments?.events?.id),
  );
  const taughtOf = groupedBy(taught, (row) => at(row.global_person_id, row.workshops?.events?.id));
  return ({ eventId, personId, globalPersonId }) => ({
    entries: entriesOf.get(personId ?? '') ?? [],
    teams: teamsOf.get(personId ?? '') ?? [],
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
  /** By account and Event, in the memory of this process: an ended Event changes only by a correction. */
  private readonly kept = new KeptAnswers<RecapPart | undefined>(TEN_MINUTES, MOST);

  // A value import, not `import type`: Nest needs the runtime class for DI metadata.
  constructor(private readonly supabase: SupabaseService) {}

  /** By `partKey`. An unknown Event, a draft or a test Event has no part. */
  async partsOf(people: readonly RecapPerson[], now: Date): Promise<Map<string, RecapPart>> {
    const db = this.supabase.service;
    const events = new Map(
      (await readEvents(db, idsOf(people.map(({ eventId }) => eventId))))
        .filter(isPublicEvent)
        .map((event) => [event.id, event]),
    );
    const asked = people.filter(({ eventId }) => events.has(eventId));
    const rowsOf = await readRows(db, asked);
    return new Map(
      asked.map((person) => [
        partKey(person),
        partOf({ event: events.get(person.eventId)!, ...rowsOf(person) }, now),
      ]),
    );
  }

  /**
   * The parts of one account at its Events, by Event id, for the list that every page of the personal space
   * reads: all that is not kept is read together, and the part of an ended Event is kept ten minutes.
   */
  async partsOfUser(
    userId: string,
    events: readonly AskedEvent[],
    now: Date,
  ): Promise<Map<string, RecapPart>> {
    const toRead: string[] = [];
    // It runs once the loop below has asked for every Event, so one round of reads serves them all.
    const read = Promise.resolve().then(async () =>
      this.partsOf(await this.peopleOfUser(userId, toRead), now),
    );
    const readOne = (eventId: string) => {
      toRead.push(eventId);
      return read.then((parts) => parts.get(partKey({ eventId, userId })));
    };
    const answers = events.map(async ({ id, ended }) => {
      const part = ended
        ? this.kept.ask(JSON.stringify([userId, id]), () => readOne(id))
        : readOne(id);
      return [id, await part] as const;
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
