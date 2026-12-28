/**
 * The cards of the Workshops (rulings 1901, 1909, 1912): those somebody followed with their instructors, how long
 * that was and among how many people, and those somebody taught. Which sessions count is `recap-parts.ts`'s.
 */
import type { RecapCard } from '@myclash/types/recap';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import type { HiddenInstructors } from '../persons/person-workshops';
import { inStartOrder } from '../workshops/session-order';
import { isWorkshopNews } from '../workshops/workshop-visibility';
import { orLeftOut } from './left-out';
import type { RecapCards } from './pick-cards';
import {
  heldSessions,
  plannedLengthOf,
  type RecapPart,
  type RecapPerson,
  type SeatRow,
  type SessionRow,
  wasFollowed,
  wasThere,
  type WorkshopRow,
} from './recap-parts';
import { idsOf, readSeats, readTaught, readTickedByHand } from './recap-reads';

/** A session that counts, with its Workshop. */
interface HeldSession {
  session: SessionRow;
  workshop: WorkshopRow;
}

export interface WorkshopPart {
  /** How many Workshops. */
  followed: number;
  taught: number;
  cards: RecapCards;
}

type TitleRow = {
  id: string;
  title: string;
  workshop_instructors: { global_person_id: string | null; display_name: string }[];
};
type BookingRow = Pick<
  SeatRow,
  'id' | 'user_id' | 'workshop_session_id' | 'checked_in_at' | 'check_in_source'
>;

export async function readWorkshopPart(
  db: SupabaseClient,
  person: RecapPerson,
  did: RecapPart['did'],
  hiddenInstructors: HiddenInstructors,
): Promise<WorkshopPart> {
  const [followed = [], taught = []] = await Promise.all([
    did.followed
      ? orLeftOut('the Workshops followed of a recap', () => readFollowed(db, person))
      : undefined,
    did.taught
      ? orLeftOut('the Workshops taught of a recap', () => readTaughtBy(db, person))
      : undefined,
  ]);
  const both = [...followed, ...taught];
  const [titles, bookings] = await Promise.all([
    orLeftOut('the titles of a recap', () => readTitles(db, workshopsOf(both))),
    orLeftOut('the people of the Workshops of a recap', () => readBookings(db, both)),
  ]);
  const titlesOf = (sessions: readonly HeldSession[]) =>
    workshopsOf(sessions).flatMap((id) => titles?.find((title) => title.id === id) ?? []);
  return {
    followed: workshopsOf(followed).length,
    taught: workshopsOf(taught).length,
    cards: {
      workshops: await readWorkshopsCard(titlesOf(followed), hiddenInstructors),
      practice: bookings && practiceOf(followed, peopleIn(followed, bookings), person),
      taught: bookings && taughtCardOf(titlesOf(taught), peopleIn(taught, bookings)),
    },
  };
}

async function readFollowed(db: SupabaseClient, { personId }: RecapPerson): Promise<HeldSession[]> {
  const { seats, tickedByHand } = await readSeats(db, idsOf([personId]));
  return byTheClock(
    seats
      .filter((seat) => wasFollowed(seat, tickedByHand))
      .flatMap(({ workshop_sessions: session }) =>
        session?.workshops && isWorkshopNews(session.workshops)
          ? [{ session, workshop: session.workshops }]
          : [],
      ),
  );
}

async function readTaughtBy(
  db: SupabaseClient,
  { globalPersonId, eventId }: RecapPerson,
): Promise<HeldSession[]> {
  const rows = await readTaught(db, idsOf([globalPersonId]));
  return byTheClock(
    rows.flatMap((row) => {
      const { workshops: workshop } = row;
      // A profile teaches at any Event.
      if (!workshop || workshop.events?.id !== eventId || !isWorkshopNews(workshop)) return [];
      return heldSessions(row).map((session) => ({ session, workshop }));
    }),
  );
}

const byTheClock = (sessions: readonly HeldSession[]) =>
  inStartOrder(sessions, ({ session }) => session.starts_at);

/** Each Workshop once, in the order of the sessions. */
const workshopsOf = (sessions: readonly HeldSession[]): string[] =>
  idsOf(sessions.map(({ workshop }) => workshop.id));

const readTitles = (db: SupabaseClient, workshopIds: readonly string[]): Promise<TitleRow[]> =>
  readEveryRowOfListOrFault<TitleRow>('the read of workshops', workshopIds, (piece) =>
    db
      .from('workshops')
      .select('id, title, workshop_instructors(id, global_person_id, display_name)')
      .in('id', piece),
  );

/** The confirmed seats of these sessions whose holder was there, by the rule that says it of her (`wasThere`). */
async function readBookings(
  db: SupabaseClient,
  sessions: readonly HeldSession[],
): Promise<BookingRow[]> {
  const sessionIds = idsOf(sessions.map(({ session }) => session.id));
  const [seats, tickedByHand] = await Promise.all([
    readEveryRowOfListOrFault<BookingRow>(
      'the read of the seats of workshop_enrollments',
      sessionIds,
      (piece) =>
        db
          .from('workshop_enrollments')
          .select('id, user_id, workshop_session_id, checked_in_at, check_in_source')
          .in('workshop_session_id', piece)
          .eq('status', 'confirmed'),
    ),
    readTickedByHand(db, sessionIds),
  ]);
  return seats.filter((seat) => wasThere(seat, tickedByHand));
}

function peopleIn(sessions: readonly HeldSession[], bookings: readonly BookingRow[]): string[] {
  const asked = new Set(sessions.map(({ session }) => session.id));
  return idsOf(
    bookings
      .filter((booking) => asked.has(booking.workshop_session_id))
      .map(({ user_id }) => user_id),
  );
}

/** An instructor who hides their Workshops is not named, as on the public pages (ruling 132). */
async function readWorkshopsCard(
  titles: readonly TitleRow[],
  hiddenInstructors: HiddenInstructors,
): Promise<RecapCard | undefined> {
  if (titles.length === 0) return undefined;
  const lines = titles.flatMap(({ workshop_instructors }) => workshop_instructors);
  const hidden = await orLeftOut('the instructors of a recap', () =>
    hiddenInstructors(idsOf(lines.map(({ global_person_id }) => global_person_id))),
  );
  return (
    hidden && {
      kind: 'workshops',
      workshops: titles.map(({ title, workshop_instructors }) => ({
        title,
        instructors: workshop_instructors
          .filter(({ global_person_id }) => !hidden.has(global_person_id ?? ''))
          .map(({ display_name }) => display_name)
          .sort((one, other) => one.localeCompare(other)),
      })),
    }
  );
}

/** How long the sessions were planned for, and who else was there. Not said when no length is known. */
function practiceOf(
  followed: readonly HeldSession[],
  people: readonly string[],
  { personId }: RecapPerson,
): RecapCard | undefined {
  const ms = followed.reduce(
    (sum, { session, workshop }) => sum + (plannedLengthOf(session, workshop) ?? 0),
    0,
  );
  const others = people.filter((id) => id !== personId).length;
  return ms > 0 ? { kind: 'practice', ms, others } : undefined;
}

const taughtCardOf = (
  titles: readonly TitleRow[],
  people: readonly string[],
): RecapCard | undefined =>
  titles.length > 0
    ? { kind: 'taught', titles: titles.map(({ title }) => title), people: people.length }
    : undefined;
