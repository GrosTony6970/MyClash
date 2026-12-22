'use client';

import type {
  DraftReport,
  DraftSkipReason,
  ReadableDraftAction,
  ReadablePerson,
  ReportedPerson,
} from '@myclash/types';
import { removedProfileCode } from '@myclash/types/removed-profile';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import type { DraftType } from './assistant-draft';

type AddPeople = Extract<ReadableDraftAction, { kind: 'add_people' }>;
type Register = Extract<ReadableDraftAction, { kind: 'register' }>;
type Unregister = Extract<ReadableDraftAction, { kind: 'unregister' }>;
/** Claude's drafts of a list of people (slice S6): added to the Event, registered, or taken out. */
export type PeopleDraft = AddPeople | Register | Unregister;
type Named = { name?: string };

/**
 * A person's name, with what is known of them in brackets. A name the API does not show (it held an id)
 * is said to be hidden. An erased person's stands as MyClash stored it, in English: said in the reader's
 * language (ruling 1067).
 */
function personWords({ name }: Named, details: readonly string[], t: Translator): string {
  const code = name === undefined ? null : removedProfileCode(name);
  const shown = code
    ? t('organizer.aiAssistant.readable.personErased', { code })
    : (name ?? t('organizer.aiAssistant.readable.personNoName'));
  return details.length > 0 ? `${shown} (${details.join(', ')})` : shown;
}

/** Their club, when it is what tells them from another person of their name; null is no club. */
const clubOf = ({ club }: ReadablePerson, t: Translator): string[] =>
  club === undefined ? [] : [club ?? t('organizer.aiAssistant.readable.personNoClub')];

/**
 * "Jean Martin (Lyon AMHE), Léa Roux". Two people of one name are named twice: they are two.
 */
export const namesOf = (people: readonly ReadablePerson[], t: Translator) =>
  people.map((person) => personWords(person, clubOf(person, t), t)).join(', ');

/** One line when the list names somebody, none otherwise. */
const line = (key: string, people: readonly ReadablePerson[], t: Translator) =>
  people.length === 0 ? [] : [t(key, { names: namesOf(people, t) })];

/**
 * Each reason's words, in the order they are said: the two of people to add, then how somebody to
 * register stands in the Tournament already, then a referee who is already as asked. Whole literal keys (the i18n sweep reads them as text).
 */
const SKIP_WORDS: Readonly<Record<DraftSkipReason, string>> = {
  already_on_roster: 'organizer.aiAssistant.readable.peopleOnEvent',
  repeated_in_list: 'organizer.aiAssistant.readable.peopleRepeated',
  registered: 'organizer.aiAssistant.readable.skippedRegistered',
  checked_in: 'organizer.aiAssistant.readable.skippedCheckedIn',
  waitlist: 'organizer.aiAssistant.readable.skippedWaitlist',
  withdrawn: 'organizer.aiAssistant.readable.skippedWithdrawn',
  disqualified: 'organizer.aiAssistant.readable.skippedDisqualified',
  already_as_asked: 'organizer.aiAssistant.readable.refereeAsAsked',
};

/** Who is left out, by reason: the draft's words and its report's are the same. */
function skipLines(
  skipped: ReadonlyArray<ReadablePerson & { reason: DraftSkipReason }>,
  t: Translator,
  words = SKIP_WORDS,
): string[] {
  return (Object.keys(words) as DraftSkipReason[]).flatMap((reason) =>
    line(
      words[reason],
      skipped.filter((skip) => skip.reason === reason),
      t,
    ),
  );
}

/** The clubs made for the people, each with the known club it looks like when there is one. */
function newClubLines(clubs: ReadonlyArray<Named & { like?: string }>, t: Translator): string[] {
  if (clubs.length === 0) return [];
  const words = clubs.map(({ name, like }) => {
    const club = name ?? t('organizer.aiAssistant.readable.clubNoName');
    return like ? t('organizer.aiAssistant.readable.clubLike', { club, like }) : club;
  });
  return [
    t(
      clubs.length === 1
        ? 'organizer.aiAssistant.readable.newClubsOne'
        : 'organizer.aiAssistant.readable.newClubs',
      { clubs: words.join(', ') },
    ),
  ];
}

/** "ACL is Amicale du Club Test": the known clubs the list names by their abbreviation. */
function knownClubLines(clubs: AddPeople['knownClubs'], t: Translator): string[] {
  if (clubs.length === 0) return [];
  const hidden = t('organizer.aiAssistant.readable.clubNoName');
  const words = clubs.map(({ name, is }) =>
    t('organizer.aiAssistant.readable.clubIs', { club: name ?? hidden, known: is ?? hidden }),
  );
  return [t('organizer.aiAssistant.readable.knownClubs', { clubs: words.join(', ') })];
}

/** A person to add: their name, then their club and HEMA Ratings number in brackets. */
function newPersonWords(person: AddPeople['people'][number], t: Translator): string {
  const { club, hemaRatingsId } = person;
  const details = [
    ...(club ? [club] : []),
    ...(hemaRatingsId
      ? [t('organizer.aiAssistant.readable.personHemaRatings', { id: hemaRatingsId })]
      : []),
  ];
  return personWords(person, details, t);
}

/** The sentence of a count: none, one or several. */
export const counted = (n: number, t: Translator, words: { one: string; many: string }) =>
  n === 1 ? t(words.one) : t(words.many, { count: n });

/**
 * Claude's draft of people added to the Event (slice S6, ruling 1061): everybody it adds by name,
 * then how many have an address, who may be there already, who is left out and why, the clubs it
 * makes and the ones it knows by their abbreviation. Never an address: the API does not answer one.
 */
function NewPeopleLines({ action, t }: { action: AddPeople; t: Translator }) {
  const { people, skipped, newClubs, knownClubs } = action;
  const withEmail = people.filter((person) => person.hasEmail).length;
  // By name alone: their clubs are in the list above.
  const sameName = people.filter((person) => person.sameName).map(({ name }) => ({ name }));
  const details = [
    ...(withEmail > 0
      ? [t('organizer.aiAssistant.readable.peopleWithEmail', { count: withEmail })]
      : []),
    ...line('organizer.aiAssistant.readable.peopleSameName', sameName, t),
    ...skipLines(skipped, t),
    ...newClubLines(newClubs, t),
    ...knownClubLines(knownClubs, t),
  ];
  return (
    <>
      {counted(people.length, t, {
        one: 'organizer.aiAssistant.readable.addPeopleOne',
        many: 'organizer.aiAssistant.readable.addPeople',
      })}{' '}
      {people.map((person) => newPersonWords(person, t)).join(', ')}
      <DetailList lines={details} />
    </>
  );
}

/** A person to register: their name, their club when it is needed, and their seed when they have one. */
function entrantWords(entrant: Register['entrants'][number], t: Translator): string {
  const { seed } = entrant;
  const seeded =
    seed === undefined ? [] : [t('organizer.aiAssistant.readable.entrantSeed', { seed })];
  return personWords(entrant, [...clubOf(entrant, t), ...seeded], t);
}

/** What was made without the `n` people of the draft: the Pools, the bracket. */
function drawnLines({ poolsMade, bracketMade }: Register, n: number, t: Translator): string[] {
  const one = n === 1;
  return [
    ...(poolsMade
      ? [
          one
            ? t('organizer.aiAssistant.readable.registerPoolsMadeOne')
            : t('organizer.aiAssistant.readable.registerPoolsMade'),
        ]
      : []),
    ...(bracketMade
      ? [
          one
            ? t('organizer.aiAssistant.readable.registerBracketMadeOne')
            : t('organizer.aiAssistant.readable.registerBracketMade'),
        ]
      : []),
  ];
}

/**
 * Claude's draft of people registered in a Tournament (slice S6, ruling 1061): everybody by name, then
 * the places there were before them, whose seed is taken, that its Pools or its bracket are made
 * already, and who is left out and how they stand there.
 */
function RegisterLines({ action, t }: { action: Register; t: Translator }) {
  const { entrants, skipped, placesLeft } = action;
  const seedTaken = entrants.filter((entrant) => entrant.seedTaken);
  const tournament = action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');
  const details = [
    ...(placesLeft === null
      ? []
      : [
          counted(placesLeft, t, {
            one: 'organizer.aiAssistant.readable.placesLeftOne',
            many: 'organizer.aiAssistant.readable.placesLeft',
          }),
        ]),
    ...line('organizer.aiAssistant.readable.seedTaken', seedTaken, t),
    ...drawnLines(action, entrants.length, t),
    ...skipLines(skipped, t, {
      ...SKIP_WORDS,
      repeated_in_list: 'organizer.aiAssistant.readable.skippedRepeated',
    }),
  ];
  return (
    <>
      {entrants.length === 1
        ? t('organizer.aiAssistant.readable.registerOne', { tournament })
        : t('organizer.aiAssistant.readable.register', { tournament, count: entrants.length })}{' '}
      {entrants.map((entrant) => entrantWords(entrant, t)).join(', ')}
      <DetailList lines={details} />
    </>
  );
}

/** A person to take out: their name, their club when it is needed, and their bouts that go. */
function leaverWords(leaver: Unregister['entrants'][number], t: Translator): string {
  const bouts = counted(leaver.bouts, t, {
    one: 'organizer.aiAssistant.readable.leaverBoutsOne',
    many: 'organizer.aiAssistant.readable.leaverBouts',
  });
  return personWords(leaver, [...clubOf(leaver, t), ...(leaver.bouts > 0 ? [bouts] : [])], t);
}

/**
 * Claude's draft of people taken out of a Tournament (slice S6, ruling 1061): everybody by name, then
 * what they leave, the bouts that go, and that nobody of the waiting list takes a place.
 */
function UnregisterLines({ action, t }: { action: Unregister; t: Translator }) {
  const { entrants, bouts } = action;
  const tournament = action.tournament ?? t('organizer.aiAssistant.readable.tournamentNoName');
  const one = entrants.length === 1;
  const details = [
    one
      ? t('organizer.aiAssistant.readable.unregisterLeavesOne')
      : t('organizer.aiAssistant.readable.unregisterLeaves'),
    bouts === 0
      ? t('organizer.aiAssistant.readable.unregisterBoutsNone')
      : counted(bouts, t, {
          one: 'organizer.aiAssistant.readable.unregisterBoutsOne',
          many: 'organizer.aiAssistant.readable.unregisterBouts',
        }),
    t('organizer.aiAssistant.readable.unregisterWaitlist'),
  ];
  return (
    <>
      {one
        ? t('organizer.aiAssistant.readable.unregisterOne', { tournament })
        : t('organizer.aiAssistant.readable.unregister', {
            tournament,
            count: entrants.length,
          })}{' '}
      {entrants.map((leaver) => leaverWords(leaver, t)).join(', ')}
      <DetailList lines={details} />
    </>
  );
}

const PEOPLE_KINDS: ReadonlySet<string> = new Set(['add_people', 'register', 'unregister']);
export const isPeopleDraft = (action: ReadableDraftAction): action is PeopleDraft =>
  PEOPLE_KINDS.has(action.kind);

/** A draft of a list of people, in its own words. */
export function PeopleLines({ action, t }: { action: PeopleDraft; t: Translator }) {
  if (action.kind === 'register') return <RegisterLines action={action} t={t} />;
  if (action.kind === 'unregister') return <UnregisterLines action={action} t={t} />;
  return <NewPeopleLines action={action} t={t} />;
}

/** How many were written, by what the draft did with them. Whole literal keys, for the sweep. */
const ADDED = {
  none: 'organizer.aiAssistant.peopleReport.addedNone',
  one: 'organizer.aiAssistant.peopleReport.addedOne',
  many: 'organizer.aiAssistant.peopleReport.added',
  notSaved: 'organizer.aiAssistant.peopleReport.notSaved',
};
const REGISTERED = {
  none: 'organizer.aiAssistant.peopleReport.registeredNone',
  one: 'organizer.aiAssistant.peopleReport.registeredOne',
  many: 'organizer.aiAssistant.peopleReport.registered',
  notSaved: 'organizer.aiAssistant.peopleReport.notSaved',
};
const TAKEN_OUT = {
  none: 'organizer.aiAssistant.peopleReport.takenOutNone',
  one: 'organizer.aiAssistant.peopleReport.takenOutOne',
  many: 'organizer.aiAssistant.peopleReport.takenOut',
  notSaved: 'organizer.aiAssistant.peopleReport.notTakenOut',
};
const REFEREES = {
  none: 'organizer.aiAssistant.peopleReport.refereesNone',
  one: 'organizer.aiAssistant.peopleReport.refereesOne',
  many: 'organizer.aiAssistant.peopleReport.referees',
  notSaved: 'organizer.aiAssistant.peopleReport.refereesNotSaved',
};
const REPORT_WORDS: Partial<Record<DraftType, typeof ADDED>> = {
  registrations_add: REGISTERED,
  registrations_remove: TAKEN_OUT,
  referee_roster: REFEREES,
};
/** The words of a draft's type; a draft of people added when the page gives none. */
const reportWords = (type?: DraftType) => (type && REPORT_WORDS[type]) ?? ADDED;

/**
 * What the Apply of a people draft did (ruling 1061.6), beside "Draft applied.": a list never stops
 * half-way, so whoever was left out is named here. It is said aloud as it appears.
 */
export function PeopleReportLines({ report, type }: { report: DraftReport; type?: DraftType }) {
  const { t } = useI18n();
  const { done, skipped, notSaved, noPlace = [], newClubs = [] } = report;
  const { withoutProfile = [], unmatchable = [] } = report;
  const words = reportWords(type);
  const named = (people: readonly ReportedPerson[]) =>
    people.map((person) => (typeof person === 'string' ? { name: person } : person));
  const details = [
    ...skipLines(skipped, t),
    ...line('organizer.aiAssistant.peopleReport.noPlace', named(noPlace), t),
    ...line(words.notSaved, named(notSaved), t),
    ...line('organizer.aiAssistant.peopleReport.withoutProfile', named(withoutProfile), t),
    ...line('organizer.aiAssistant.peopleReport.unmatchable', named(unmatchable), t),
    ...newClubLines(named(newClubs), t),
  ];
  return (
    <div role="status" className="text-sm text-foreground">
      {done.length === 0 ? t(words.none) : counted(done.length, t, words)}
      <DetailList lines={details} />
    </div>
  );
}

/** What follows a draft's main sentence, or its report's: one line each. */
export function DetailList({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="mt-1 list-disc space-y-1 pl-5 text-foreground-secondary">
      {lines.map((words) => (
        <li key={words}>{words}</li>
      ))}
    </ul>
  );
}
