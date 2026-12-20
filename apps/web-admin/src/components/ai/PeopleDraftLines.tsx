'use client';

import type { DraftReport, DraftSkipReason, ReadableDraftAction } from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';

type AddPeople = Extract<ReadableDraftAction, { kind: 'add_people' }>;
type Named = { name?: string };

/**
 * "Jean Martin, Léa Roux"; a name the API does not show (it held an id) is said to be hidden. Two
 * people of one name are named twice: they are two.
 */
const namesOf = (people: readonly Named[], t: Translator) =>
  people.map(({ name }) => name ?? t('organizer.aiAssistant.readable.personNoName')).join(', ');

/** One line when the list names somebody, none otherwise. */
const line = (key: string, people: readonly Named[], t: Translator) =>
  people.length === 0 ? [] : [t(key, { names: namesOf(people, t) })];

/** Who is left out, by reason: the draft's words and its report's are the same. */
function skipLines(
  skipped: ReadonlyArray<Named & { reason: DraftSkipReason }>,
  t: Translator,
): string[] {
  const by = (reason: DraftSkipReason) => skipped.filter((skip) => skip.reason === reason);
  return [
    ...line('organizer.aiAssistant.readable.peopleOnEvent', by('already_on_roster'), t),
    ...line('organizer.aiAssistant.readable.peopleRepeated', by('repeated_in_list'), t),
  ];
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

/** A person of the draft: their name, then their club and HEMA Ratings number in brackets. */
function personWords(person: AddPeople['people'][number], t: Translator): string {
  const { club, hemaRatingsId } = person;
  const details = [
    ...(club ? [club] : []),
    ...(hemaRatingsId
      ? [t('organizer.aiAssistant.readable.personHemaRatings', { id: hemaRatingsId })]
      : []),
  ];
  const name = namesOf([person], t);
  return details.length > 0 ? `${name} (${details.join(', ')})` : name;
}

/** The sentence of a count: none, one or several. */
const counted = (n: number, t: Translator, words: { one: string; many: string }) =>
  n === 1 ? t(words.one) : t(words.many, { count: n });

/**
 * Claude's draft of people added to the Event (slice S6, ruling 1061): everybody it adds by name,
 * then how many have an address, who may be there already, who is left out and why, the clubs it
 * makes and the ones it knows by their abbreviation. Never an address: the API does not answer one.
 */
export function NewPeopleLines({ action, t }: { action: AddPeople; t: Translator }) {
  const { people, skipped, newClubs, knownClubs } = action;
  const withEmail = people.filter((person) => person.hasEmail).length;
  const sameName = people.filter((person) => person.sameName);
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
      {people.map((person) => personWords(person, t)).join(', ')}
      <DetailList lines={details} />
    </>
  );
}

/**
 * What the Apply of a people draft did (ruling 1061.6), beside "Draft applied.": a list never stops
 * half-way, so whoever was left out is named here. It is said aloud as it appears.
 */
export function PeopleReportLines({ report }: { report: DraftReport }) {
  const { t } = useI18n();
  const { done, skipped, notSaved, withoutProfile = [], unmatchable = [], newClubs = [] } = report;
  const named = (names: readonly string[]) => names.map((name) => ({ name }));
  const details = [
    ...skipLines(skipped, t),
    ...line('organizer.aiAssistant.peopleReport.notSaved', named(notSaved), t),
    ...line('organizer.aiAssistant.peopleReport.withoutProfile', named(withoutProfile), t),
    ...line('organizer.aiAssistant.peopleReport.unmatchable', named(unmatchable), t),
    ...newClubLines(named(newClubs), t),
  ];
  return (
    <div role="status" className="text-sm text-foreground">
      {done.length === 0
        ? t('organizer.aiAssistant.peopleReport.addedNone')
        : counted(done.length, t, {
            one: 'organizer.aiAssistant.peopleReport.addedOne',
            many: 'organizer.aiAssistant.peopleReport.added',
          })}
      <DetailList lines={details} />
    </div>
  );
}

function DetailList({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="mt-1 list-disc space-y-1 pl-5 text-foreground-secondary">
      {lines.map((words) => (
        <li key={words}>{words}</li>
      ))}
    </ul>
  );
}
