/**
 * referee-roster-draft.ts — `draft_referee_roster`, Claude's draft of the Event's referee list (slice S8;
 * rulings 1049, 1050, 1063). Marie says "Paul, Anna and Léo referee; Paul is director; Léo only on
 * Saturday, until 16:00". The tool saves ONE draft and answers it in words with a confirmation
 * (`saveDraft`); her "yes" is `apply_draft`, whose `report` says who was changed, person by person.
 *
 * Who a name means: somebody given roles, days or taken off is looked for on the referee list first, then
 * among the Event's people; a name alone, to add somebody, among both. A name that fits two people is
 * asked, never guessed, and whoever shares a name is shown with their club. Every problem of the list is
 * said in one refusal, so Claude corrects it once.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fold } from '../../../common/fold';
import { rosterAction, type RosterAsk } from '../../organizer-ai-assistant/referee-roster-action';
import {
  MAX_REFEREES_PER_DRAFT,
  type DaysAsked,
} from '../../organizer-ai-assistant/referee-roster-draft';
import {
  readRosterGround,
  type RosterGround,
} from '../../organizer-ai-assistant/referee-roster-ground';
import {
  peopleByName,
  personWords,
  shownName,
  type AskedPerson,
  type PeopleFound,
  type PeopleProblemKind,
} from '../../persons/person-by-name';
import { availabilityDaysSchema } from '../../referees/referee-availability';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

interface AskedDay {
  date: string;
  from?: string;
  to?: string;
}

export type AskedReferee = AskedPerson & {
  takeOff?: boolean;
  roles?: string[];
  days?: AskedDay[];
};

export interface DraftRosterArgs {
  event: string;
  people: AskedReferee[];
}

/** What to do about each problem of a name on the Event's people list. */
const ADD_FIRST: Readonly<Record<PeopleProblemKind, string>> = {
  missing: 'Add them to the Event first with draft_people, or correct the name.',
  otherClub: 'Ask again with that club, or give no club.',
  several: 'Say which one with `club`.',
  twins: 'Change them on the Referees page of MyClash.',
  hidden: 'Change them on the Referees page of MyClash.',
};
/** The same on the referee list. */
const ON_LIST: Readonly<Record<PeopleProblemKind, string>> = {
  ...ADD_FIRST,
  missing: 'event_referees gives the names of the list.',
};

/** Who each entry means, by the order of the file's header, and every problem with a name. */
function whoIsMeant(
  { roster, listed }: RosterGround,
  people: readonly AskedReferee[],
  event: string,
): { found: PeopleFound['people']; faults: string[] } {
  const where = `on the referee list of ${event}`;
  const isListed = ({ id }: { id: string }) => listed.has(id);
  const ofList = people.map((one) => {
    if (one.takeOff) return true;
    if ((one.roles ?? one.days) === undefined) return false;
    // Not on the list by that name, or by that club: somebody of the Event is meant.
    const { problems } = peopleByName(roster, [one], where, isListed);
    return !problems.some(({ kind }) => kind === 'missing' || kind === 'otherClub');
  });
  const onList = peopleByName(
    roster,
    people.map((one, index) => (ofList[index] ? one : null)),
    where,
    isListed,
  );
  const onEvent = peopleByName(
    roster,
    people.map((one, index) => (ofList[index] ? null : one)),
    `on ${event}`,
  );
  return {
    found: people.map((_, index) => onList.people[index] ?? onEvent.people[index] ?? null),
    faults: [
      ...onList.problems.map(({ kind, words }) => `${words} ${ON_LIST[kind]}`),
      ...onEvent.problems.map(({ kind, words }) => `${words} ${ADD_FIRST[kind]}`),
    ],
  };
}

/** Minutes into the day of `HH:MM`; 24:00 is its end. */
const minuteOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** The days as the owner takes them, or null when a date is twice or a start is not before its end. */
function daysOf(days: readonly AskedDay[]): DaysAsked | null {
  const asked = days.map(({ date, from, to }) =>
    from === undefined && to === undefined
      ? { date }
      : { date, fromMinute: minuteOf(from ?? '00:00'), toMinute: minuteOf(to ?? '24:00') },
  );
  return availabilityDaysSchema.safeParse(asked).data ?? null;
}

const quoted = (words: Iterable<string>): string => [...new Set(words)].join(', ');

/** The roles a person is given, by the names the Event has, and the ones it does not have. */
function rolesOf(skills: RosterGround['skills'], asked: readonly string[]) {
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const text of asked) {
    const named = skills.filter(({ name }) => fold(name.trim()) === fold(text.trim()));
    if (named.length === 1) ids.push(named[0]!.id);
    else unknown.push(shownName(text.trim()) ?? 'a role that cannot be shown');
  }
  return { ids: [...new Set(ids)], unknown };
}

/** What the list asks of each person found, and what is wrong with it, whoever is still to be named. */
function asksOf(
  ground: RosterGround,
  people: readonly AskedReferee[],
  found: PeopleFound['people'],
) {
  const asks: RosterAsk[] = [];
  const unknownRoles: string[] = [];
  const badDays: string[] = [];
  const both: string[] = [];
  const twice: string[] = [];
  const noProfile: string[] = [];
  const seen = new Set<string>();
  people.forEach((asked, index) => {
    const { ids, unknown } = rolesOf(ground.skills, asked.roles ?? []);
    unknownRoles.push(...unknown);
    const person = found[index];
    if (!person) return;
    const who = personWords(person);
    if (ground.withoutProfile.has(person.id)) noProfile.push(who);
    if (seen.has(person.id)) twice.push(who);
    seen.add(person.id);
    if (asked.takeOff && (asked.roles ?? asked.days)) both.push(who);
    const days = asked.days ? daysOf(asked.days) : null;
    if (asked.days && !days) badDays.push(who);
    asks.push({ personId: person.id, takeOff: asked.takeOff === true, roles: ids, days });
  });
  return { asks, faults: listFaults(ground, { unknownRoles, noProfile, twice, both, badDays }) };
}

/** What is wrong with the list, beside its names: each fault once, with whoever has it. */
function listFaults(
  { skills }: RosterGround,
  wrong: Record<'unknownRoles' | 'noProfile' | 'twice' | 'both' | 'badDays', readonly string[]>,
): string[] {
  const { unknownRoles, noProfile, twice, both, badDays } = wrong;
  const roles = skills.map(({ name }) => shownName(name)).filter(Boolean);
  const say = (who: readonly string[], words: (names: string) => string) =>
    who.length === 0 ? [] : [words(quoted(who))];
  return [
    ...say(unknownRoles, (names) => `No such role: ${names}. The Event has: ${roles.join(', ')}.`),
    ...say(
      noProfile,
      (names) =>
        `MyClash has no profile for ${names}. Link or create one on the Participants page first.`,
    ),
    ...say(twice, (names) => `Given twice in this list: ${names}. Give each person once.`),
    ...say(both, (names) => `Taken off, and given roles or days: ${names}. Ask one or the other.`),
    ...say(
      badDays,
      (names) =>
        `The days of ${names} are not clear: give each date once, and \`from\` before \`to\`.`,
    ),
  ];
}

/** `draft_referee_roster`: the Event's referee list changed, as one draft. */
export async function draftRefereeRoster(
  args: DraftRosterArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const { refereeBoard, qualifications } = deps;
  const owners = { refereeBoard, qualifications };
  const db = deps.supabase.service;
  const ground = await readRosterGround(db, owners, event.id);
  const { found, faults: names } = whoIsMeant(ground, args.people, event.name);
  const { asks, faults } = asksOf(ground, args.people, found);
  const known = asks.filter(
    (ask, index) =>
      !ground.withoutProfile.has(ask.personId) &&
      asks.findIndex((one) => one.personId === ask.personId) === index,
  );
  const built = await rosterAction(
    { db, owners, eventId: event.id, actorUserId: caller.userId },
    ground,
    known,
  );
  const refused = 'refusals' in built ? built.refusals.map(({ message }) => message) : [];
  const all = [...names, ...faults, ...refused];
  if (all.length > 0) return { refusal: all.join(' ') };
  if (!('action' in built)) return { refusal: 'The Event changed just now. Ask again.' };
  const { changes, off } = built.action as { changes: unknown[]; off: unknown[] };
  if (changes.length + off.length === 0) {
    return {
      refusal: `Nothing to change: ${quoted(found.flatMap((one) => (one ? [personWords(one)] : [])))} ${
        found.length === 1 ? 'is' : 'are'
      } on the referee list already, as asked.`,
    };
  }
  return saveDraft(gate, [built.action], caller, deps);
}

const hour = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const day = z.object({
  date: z.iso.date(),
  from: z.string().regex(hour, 'An hour is HH:MM').optional(),
  to: z.union([z.string().regex(hour, 'An hour is HH:MM'), z.literal('24:00')]).optional(),
});
/** Plain capped strings: our own checks word what is wrong with one, and quote no address. */
const person = z.object({
  name: z.string().min(1).max(200),
  club: z.string().max(300).optional(),
  takeOff: z.boolean().optional(),
  roles: z.array(z.string().min(1).max(100)).min(1).max(10).optional(),
  days: z.array(day).max(60).optional(),
});

export function registerRefereeRosterDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_referee_roster',
    {
      description:
        "Draft changes of an Event's referee list: people put on it, roles given, days set, people taken " +
        "off. `event` is the Event's web address (my_events). `people` is 1 to 60 of " +
        '`{ name, club?, takeOff?, roles?, days? }`, each person once: `name` the whole name, in any ' +
        'order; `club` only to tell two people of one name apart ("no club" for the one who has none); ' +
        "`roles` the names of roles from event_referees, given beside those they have; `days` the Event's " +
        'dates they can referee, `{ date, from?, to? }` with hours as HH:MM, in place of the days they ' +
        'have (`[]`: every day); `takeOff` true to take them off the list with their assignments. A name ' +
        'alone, or with roles or days, puts somebody on the list who is not there: they must be on the ' +
        'Event (draft_people), and their MyClash profile is then marked as a referee. This tool takes no ' +
        'single role away, ticks no Tournament and never says or sets a rating: that is done on the ' +
        'Referees page. A role given, or given back after it was taken away, has no rating until then. Tell the person, by name: who is `added`, and the `rolesHeld` they have already ' +
        'from an earlier time on the list; the `roles` given; the `days` before and after, and ' +
        '`dutiesOutside`, how many of their assignments are outside the new days (they stay until somebody ' +
        'changes them); who goes `off` and with how many assignments (`duties`); who is `unchanged`. ' +
        'Somebody given with a `club` (null: no club) shares their name with another person: say the club. ' +
        'Refused, all in one answer: a name that fits nobody or several people, a role the Event does not ' +
        'have, more than three roles for one person, a date outside the Event, somebody to take off who has ' +
        'refereed a bout, or who has assignments while the referees are locked.' +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        people: z
          .array(person)
          .min(1)
          .max(MAX_REFEREES_PER_DRAFT, `At most ${MAX_REFEREES_PER_DRAFT} people in one draft.`),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_referee_roster', () => draftRefereeRoster(input, caller, deps)),
  );
}
