/**
 * team-draw-draft.ts — the `draw_teams` action as a draft stores it (slice S9; rulings 1078, 1080.10): its
 * shape, what the draft check refuses in it, and its words. What it does is `team-draw-action.ts`'s.
 *
 * At random, who will be with whom is dealt after the yes: the draft holds nothing that could tell it, and
 * its people stand in name order. By rating nothing is left to chance, so it holds the teams. Every person
 * stands as `personId` beside their name (ruling 1067), and nobody's rating is in it.
 */
import type { ReadableDraftAction } from '@myclash/types';
import { TEAM_DRAW_MAX_PEOPLE } from '@myclash/types/team-view';
import { z } from 'zod';
import { shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { storedReferee as person } from './pool-crew-draft';
import { shapeFaults } from './pool-round-action';

type Action = Record<string, unknown>;

/** The languages a draw names its teams in. */
export const DRAW_LANGUAGES = ['en', 'fr'] as const;
export const DRAW_ORDERS = ['random', 'byRating'] as const;

const count = z.number().int().min(0);
const DRAW = z.strictObject({
  kind: z.literal('draw_teams'),
  tournamentId: z.string(),
  name: z.string().min(1),
  order: z.enum(DRAW_ORDERS),
  language: z.enum(DRAW_LANGUAGES),
  /** The Tournament's team size. */
  size: z.number().int().min(1).max(10),
  /** How many teams, and how many people stay out of a whole one. */
  teams: count,
  leftOut: count,
  /** Everybody the draw takes, in name order; on the referee list, or null: nothing tells. */
  people: z.array(person.extend({ referee: z.boolean().nullable() })).min(2),
  /** The Tournament has team rules, and a draw does not ask about them. */
  hasRules: z.boolean(),
  byRating: z
    .strictObject({
      /** The order the draw deals, by id. */
      dealt: z.array(z.uuid()),
      unrated: count,
      teams: z.array(z.array(person)),
      leftOut: z.array(person),
    })
    .nullable(),
});
export type DrawDraft = z.infer<typeof DRAW>;
export type DrawOrder = DrawDraft['order'];
export type DrawLanguage = DrawDraft['language'];

/** Not too many people, nobody twice, and the teams by rating only. Nothing stored is quoted. */
export function drawFaults(action: Action): string[] {
  const shape = shapeFaults(DRAW, action, 'A Team draw draft');
  if (shape.length > 0) return shape;
  const { people, order, byRating } = action as DrawDraft;
  const ids = new Set(people.map(({ personId }) => personId));
  return [
    ...(people.length <= TEAM_DRAW_MAX_PEOPLE
      ? []
      : [`At most ${TEAM_DRAW_MAX_PEOPLE} people in one Team draw`]),
    ...(ids.size === people.length ? [] : ['Somebody is in the draw twice']),
    ...((order === 'byRating') === (byRating !== null)
      ? []
      : ['Only a draw by rating holds its teams before the yes']),
  ];
}

/** A `draw_teams` action in words, as the draft stored it. */
export function readableTeamDraw(action: Action): ReadableDraftAction {
  const { data } = DRAW.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  const { name, order, language, size, teams, leftOut, people, hasRules, byRating } = data;
  return {
    kind: 'draw_teams',
    tournament: shownName(name) ?? undefined,
    ...{ order, language, size, teams, leftOut },
    people: people.map(({ referee, ...one }) => ({ ...readablePerson(one), referee })),
    rules: hasRules,
    ...(byRating && {
      byRating: {
        unrated: byRating.unrated,
        teams: byRating.teams.map((team) => team.map((one) => readablePerson(one))),
        leftOut: byRating.leftOut.map((one) => readablePerson(one)),
      },
    }),
  };
}
