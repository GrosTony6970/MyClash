/**
 * teams-save-draft.ts — the `save_teams` action as a draft stores it (slice S9, ruling 1080): its shape,
 * what the draft check refuses in it, and its words. What it does is `teams-save-action.ts`'s.
 *
 * Every person stands as `personId` beside their name, so an erasure finds them (ruling 1067); a finding of
 * the women rule holds nobody (ruling 1080.7). `ask` and `expected` hold ids alone: what was asked, and the
 * roster the words were made from, for Apply to ask again and compare.
 */
import { createTranslator, messages } from '@myclash/i18n';
import type { ReadableDraftAction, ReadableSavedTeam, ReadableTeamRule } from '@myclash/types';
import { TEAM_OUT_STATUSES } from '@myclash/types/team-out';
import { teamRuleFindingText } from '@myclash/types/team-rule-text';
import { TEAM_RULE_KINDS } from '@myclash/types/team-rules';
import { TEAM_DRAW_MAX_PEOPLE } from '@myclash/types/team-view';
import { z } from 'zod';
import { personWords, shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { storedReferee as person } from './pool-crew-draft';
import { shapeFaults } from './pool-round-action';

type Action = Record<string, unknown>;

/** The teams of one draft, and the people it names in all (ruling 1080.2). */
export const MAX_TEAMS_PER_DRAFT = 32;
export const MAX_PEOPLE_PER_DRAFT = TEAM_DRAW_MAX_PEOPLE;

const seat = z.number().int().min(1).max(10);
/** A place on the team: a seat, or null for a Reserve. */
const place = seat.nullable();
const change = <T extends z.ZodType>(value: T) =>
  z.strictObject({ before: value.nullable(), after: value.nullable() });

const ask = z.strictObject({
  teamId: z.uuid().nullable(),
  name: z.string().min(1),
  newName: z.string().optional(),
  size: seat.optional(),
  color: z.string().nullable().optional(),
  seed: z.number().int().min(1).nullable().optional(),
  people: z.array(z.uuid()),
  seats: z.array(z.strictObject({ seat, personId: z.uuid() })),
  reservesAdd: z.array(z.uuid()),
  reservesRemove: z.array(z.uuid()),
  remove: z.array(z.uuid()),
  captain: z.uuid().nullable().optional(),
  accept: z.array(z.enum(TEAM_RULE_KINDS)),
});

const rule = z.strictObject({
  kind: z.enum(TEAM_RULE_KINDS),
  status: z.enum(['breaks', 'missing', 'incomplete']),
  numbers: z.record(z.string(), z.number()),
  reason: z.enum(['no_weapon', 'rating_not_taken', 'gender_unknown']).nullable(),
  people: z.array(person),
  /** `now`: the yes accepts it; `before`: it was accepted, and still holds. */
  accepted: z.enum(['now', 'before']).nullable(),
});

const team = z.strictObject({
  ask,
  /** The name it has now, a new team's name. */
  name: z.string().min(1),
  out: z.enum(TEAM_OUT_STATUSES).nullable(),
  newName: z.string().optional(),
  color: change(z.string()).optional(),
  seed: change(z.number()).optional(),
  sizeBefore: seat.optional(),
  joins: z.array(person.extend({ seat: place })),
  leaves: z.array(person.extend({ seat: place })),
  moves: z.array(person.extend({ from: place, to: place })),
  captainChange: change(person).optional(),
  size: seat,
  seats: z.array(
    z.strictObject({ seat, weapon: z.string().nullable(), person: person.nullable() }),
  ),
  reserves: z.array(person),
  captain: person.nullable(),
  /** The save writes the roster: its people or its size change, or it is a new team with people. */
  savesRoster: z.boolean(),
  /** The roster it had when the words were made; null for a new team. */
  expected: z
    .strictObject({
      size: seat,
      members: z.array(
        z.strictObject({ personId: z.uuid(), position: place, captain: z.boolean() }),
      ),
    })
    .nullable(),
  rules: z.array(rule),
  unchecked: z.boolean(),
  ratingsNotRead: z.boolean(),
  inNoPool: z.boolean(),
  mayMoveReferees: z.boolean(),
});

const SAVE = z.strictObject({
  kind: z.literal('save_teams'),
  tournamentId: z.string(),
  name: z.string().min(1),
  rulesUnreadable: z.boolean(),
  teams: z.array(team).min(1),
});
export type TeamsDraft = z.infer<typeof SAVE>;
export type DraftTeam = TeamsDraft['teams'][number];
export type DraftTeamRule = DraftTeam['rules'][number];
export type TeamAsk = DraftTeam['ask'];

/** How many people an ask names, each as often as it does. */
export const peopleNamed = (asks: readonly TeamAsk[]): number =>
  asks.reduce(
    (all, { people, seats, reservesAdd, reservesRemove, remove, captain }) =>
      all +
      [people, seats, reservesAdd, reservesRemove, remove].flat().length +
      (typeof captain === 'string' ? 1 : 0),
    0,
  );

/** Not too much in one draft, and no team twice. Nothing stored is quoted. */
export function teamsFaults(action: Action): string[] {
  const shape = shapeFaults(SAVE, action, 'A draft of teams');
  if (shape.length > 0) return shape;
  const asks = (action as TeamsDraft).teams.map((one) => one.ask);
  const ids = asks.flatMap(({ teamId }) => teamId ?? []);
  return [
    ...(asks.length <= MAX_TEAMS_PER_DRAFT
      ? []
      : [`At most ${MAX_TEAMS_PER_DRAFT} teams in one draft`]),
    ...(peopleNamed(asks) <= MAX_PEOPLE_PER_DRAFT
      ? []
      : [`At most ${MAX_PEOPLE_PER_DRAFT} people in one draft of teams`]),
    ...(new Set(ids).size === ids.length ? [] : ['A team is in the draft twice']),
  ];
}

const english = createTranslator(messages.en);

/** One rule in English, as the Teams tab words it, with who it names. */
export const ruleWords = ({
  people,
  ...found
}: Pick<DraftTeamRule, 'kind' | 'numbers' | 'reason' | 'people'>) =>
  teamRuleFindingText(
    english,
    found,
    people
      .map(({ name, club }) =>
        personWords({
          name: shownName(name) ?? 'somebody',
          ...(club === undefined ? {} : { club }),
        }),
      )
      .join(', '),
  );

const ACCEPTED = {
  now: 'accepted although: ',
  before: 'accepted before, and still so: ',
} as const;

export const readableRule = (found: DraftTeamRule): ReadableTeamRule => ({
  ...found,
  people: found.people.map((one) => readablePerson(one)),
  words: `${found.accepted ? ACCEPTED[found.accepted] : ''}${ruleWords(found)}`,
});

const shownIn = <T>({ before, after }: { before: T; after: T }, words: (value: T) => T) => ({
  before: words(before),
  after: words(after),
});
const orNobody = (one: z.infer<typeof person> | null) => one && readablePerson(one);

function readableTeam(one: DraftTeam): ReadableSavedTeam {
  const { ask: asked, out, newName, color, seed, sizeBefore, size, captainChange } = one;
  return {
    team: shownName(one.name) ?? undefined,
    isNew: asked.teamId === null,
    ...(out && { out }),
    ...(newName !== undefined && { newName: shownName(newName) ?? '' }),
    ...(color && { color: shownIn(color, shownName) }),
    ...(seed && { seed }),
    ...(sizeBefore !== undefined && { size: { before: sizeBefore, after: size } }),
    joins: one.joins.map(({ seat: to, ...who }) => ({ ...readablePerson(who), seat: to })),
    leaves: one.leaves.map(({ seat: had, ...who }) => ({ ...readablePerson(who), seat: had })),
    moves: one.moves.map(({ from, to, ...who }) => ({ ...readablePerson(who), from, to })),
    ...(captainChange && {
      captain: {
        before: orNobody(captainChange.before),
        after: orNobody(captainChange.after),
      },
    }),
    after: {
      seats: one.seats.map(({ seat: number, weapon, person: holder }) => ({
        seat: number,
        ...(weapon && { weapon: shownName(weapon) ?? '' }),
        person: orNobody(holder),
      })),
      reserves: one.reserves.map((who) => readablePerson(who)),
      captain: orNobody(one.captain),
    },
    rules: one.rules.map(readableRule),
    notFullyChecked: one.unchecked,
    ratingsNotRead: one.ratingsNotRead,
    inNoPool: one.inNoPool,
    mayMoveReferees: one.mayMoveReferees,
  };
}

/** A `save_teams` action in words, as the draft stored it. */
export function readableTeams(action: Action): ReadableDraftAction {
  const { data } = SAVE.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  return {
    kind: 'save_teams',
    tournament: shownName(data.name) ?? undefined,
    rulesUnreadable: data.rulesUnreadable,
    teams: data.teams.map(readableTeam),
  };
}
