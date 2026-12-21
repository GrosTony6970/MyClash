/**
 * auto-assign-draft.ts — the `auto_assign_referees` action as a draft stores it (slice S8, ruling 1063.7):
 * its shape, what the draft check refuses in it, and its words. What it does is
 * `auto-assign-action.ts`'s.
 */
import { createTranslator, messages } from '@myclash/i18n';
import { emptyPlaceText } from '@myclash/rulesets/scheduling/referee-reason-text';
import type { ReadableDraftAction, ReadablePlannedPlace } from '@myclash/types';
import { z } from 'zod';
import { plainText } from '../../common/plain-text';
import { shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { storedReferee } from './pool-crew-draft';
import { shapeFaults } from './pool-round-action';

type Action = Record<string, unknown>;

/**
 * At most this many places in one draft, counted as it holds them (each that changes or stays empty), at the
 * tool and at Apply alike: more are filled on the Referees page.
 */
export const MAX_PLACES_PER_PLAN = 500;

const english = createTranslator(messages.en);

const count = z.number().int().min(0);
const PLACE = z.strictObject({
  /** The place's own name, null when Staffing gives it none; and the names of the roles it takes. */
  place: z.string().nullable(),
  roles: z.array(z.string()),
  /** Who comes: in which role, when the place takes several, and on which bouts, when not on all. */
  takes: z.array(
    storedReferee.extend({ role: z.string().nullable(), bouts: z.array(z.string()).nullable() }),
  ),
  leaves: z.array(storedReferee),
  /** Why nobody was found, by code; null: the place is full. `isPartly`: somebody has some of its bouts. */
  empty: z.array(z.string()).nullable(),
  isPartly: z.boolean(),
});
const PLAN = z.strictObject({
  kind: z.literal('auto_assign_referees'),
  /** Names the plan the words are of: Apply writes this one or nothing. */
  planKey: z.string().min(1),
  /** The Pools, rounds and bouts where somebody comes or goes, or a place stays empty, by their start. */
  units: z.array(
    z.strictObject({
      unit: z.string(),
      start: z.string().nullable(),
      uncheckedFighters: z.boolean(),
      places: z.array(PLACE).min(1),
    }),
  ),
  /** The others the plan is about: full, and as they were. */
  unitsAsTheyAre: count,
  /** Assignments made by hand: they stay. */
  keptByHand: count,
  /** Pools, rounds and bouts that have started: left alone (ruling 1065). */
  startedUnits: count,
});
export type AutoAssignDraft = z.infer<typeof PLAN>;
export type AutoAssignUnit = AutoAssignDraft['units'][number];
export type AutoAssignPlace = AutoAssignUnit['places'][number];

/** Somebody comes or goes, and not over the cap. Nothing stored is quoted. */
export function autoAssignFaults(action: Action): string[] {
  const shape = shapeFaults(PLAN, action, 'An auto-assign draft');
  if (shape.length > 0) return shape;
  const places = (action as AutoAssignDraft).units.flatMap((unit) => unit.places);
  return [
    ...(places.some(({ takes, leaves }) => takes.length + leaves.length > 0)
      ? []
      : ['An auto-assign draft changes a place']),
    ...(places.length <= MAX_PLACES_PER_PLAN
      ? []
      : [`At most ${MAX_PLACES_PER_PLAN} places in one draft`]),
  ];
}

const shownList = (names: readonly string[]): string[] =>
  names.map(shownName).filter((name) => name !== null);

function readablePlace(stored: AutoAssignPlace): ReadablePlannedPlace {
  const { place, roles, takes, leaves, empty, isPartly } = stored;
  const own = place === null ? null : shownName(place);
  return {
    ...(own ? { place: own } : {}),
    roles: shownList(roles),
    takes: takes.map(({ role, bouts, ...person }) => {
      const taken = role === null ? null : shownName(role);
      return {
        ...readablePerson(person),
        ...(taken ? { role: taken } : {}),
        ...(bouts ? { bouts: bouts.map(plainText).filter((code) => code !== undefined) } : {}),
      };
    }),
    leaves: leaves.map((person) => readablePerson(person)),
    ...(empty
      ? {
          empty: {
            bouts: isPartly ? ('some' as const) : ('all' as const),
            reasons: empty.map((code) => ({ code, words: emptyPlaceText(english, code) })),
          },
        }
      : {}),
  };
}

/** An `auto_assign_referees` action in words, as the draft stored it; the starts read in `timezone`. */
export function readableAutoAssign(action: Action, timezone: string): ReadableDraftAction {
  const { data } = PLAN.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  return {
    kind: 'auto_assign_referees',
    timezone,
    units: data.units.map(({ unit, start, uncheckedFighters, places }) => ({
      unit: shownName(unit) ?? undefined,
      start,
      ...(uncheckedFighters ? { uncheckedFighters } : {}),
      places: places.map(readablePlace),
    })),
    unitsAsTheyAre: data.unitsAsTheyAre,
    keptByHand: data.keptByHand,
    startedUnits: data.startedUnits,
  };
}
