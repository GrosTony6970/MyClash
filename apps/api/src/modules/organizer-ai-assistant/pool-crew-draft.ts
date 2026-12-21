/**
 * pool-crew-draft.ts — the `set_pool_crew` action as a draft stores it (slice S8, ruling 1063): its shape,
 * what the draft check refuses in it, and its words. What it does is `pool-crew-action.ts`'s.
 */
import { createTranslator, messages } from '@myclash/i18n';
import { refereeReasonText } from '@myclash/rulesets/scheduling/referee-reason-text';
import type { ReadableCrewPlace, ReadableDraftAction } from '@myclash/types';
import { z } from 'zod';
import { plainText } from '../../common/plain-text';
import { shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { shapeFaults } from './pool-round-action';

type Action = Record<string, unknown>;

/** At most this many places in one draft: a Tournament has at most six for a Pool. */
export const MAX_PLACES_PER_DRAFT = 6;

const english = createTranslator(messages.en);

const role = z.strictObject({ id: z.string().min(1), name: z.string() });
/** Somebody of the referee list, or who was on it: no name when it cannot be shown. */
export const storedReferee = z.strictObject({
  personId: z.uuid(),
  name: z.string().optional(),
  club: z.string().nullable().optional(),
});
const count = z.number().int().min(0);
const CREW = z.strictObject({
  kind: z.literal('set_pool_crew'),
  tournamentId: z.string(),
  name: z.string().min(1),
  poolId: z.string(),
  pool: z.string().min(1),
  /** How many bouts the Pool has: a place may be nobody's on every one of them. */
  bouts: count,
  /** The places that change, in the order they are written. */
  places: z.array(
    z.strictObject({
      role,
      /** Who takes it; null: nobody. */
      referee: storedReferee.nullable(),
      leaving: z.array(storedReferee.extend({ bouts: count })),
      /** The bouts left out, where they fight, each with who keeps the place there. */
      own: z.array(z.strictObject({ bout: z.string(), keeps: z.array(storedReferee) })),
      nobodyOn: z.array(z.string()),
      /** The Discouraged reasons the yes goes over (ADR-016), and no other. */
      warnings: z.array(z.strictObject({ code: z.string(), label: z.string() })),
    }),
  ),
  /** The places that are so already, asked again at Apply. */
  unchanged: z.array(z.strictObject({ role, referee: storedReferee.nullable() })),
  /** A team of the Pool cannot be fully checked (ruling 1126): the draft's notice says it. */
  uncheckedFighters: z.boolean(),
});
export type CrewDraft = z.infer<typeof CREW>;
export type CrewPlace = CrewDraft['places'][number];
export type CrewPerson = z.infer<typeof storedReferee>;

/** Something changes, nobody and no role is twice, and not too many. Nothing stored is quoted. */
export function crewFaults(action: Action): string[] {
  const shape = shapeFaults(CREW, action, 'A Pool referees draft');
  if (shape.length > 0) return shape;
  const { places, unchanged } = action as CrewDraft;
  const all = [...places, ...unchanged];
  const twice = (ids: readonly (string | undefined)[]) => {
    const given = ids.filter((id) => id !== undefined);
    return new Set(given).size < given.length;
  };
  return [
    ...(places.length > 0 ? [] : ['A Pool referees draft changes a place']),
    ...(all.length <= MAX_PLACES_PER_DRAFT
      ? []
      : [`At most ${MAX_PLACES_PER_DRAFT} places in one draft`]),
    ...(twice(all.map((place) => place.role.id)) ? ['A role is given once in one draft'] : []),
    ...(twice(all.map(({ referee }) => referee?.personId))
      ? ['Nobody takes two places in one draft']
      : []),
  ];
}

const readableRole = ({ name }: { name: string }) => shownName(name) ?? undefined;
const readableReferee = (referee: CrewPerson | null) => (referee ? readablePerson(referee) : null);
const codes = (bouts: readonly string[]) =>
  bouts.map(plainText).filter((code): code is string => code !== undefined);

/** The checker's reason, as the page words it by its code, and as Claude reads it. */
const readableWarning = ({ code, label }: CrewPlace['warnings'][number]) => {
  const against = shownName(label) ?? '';
  return { code, label: against, words: refereeReasonText(english, code as never, against) };
};

function readablePlace(place: CrewPlace, bouts: number): ReadableCrewPlace {
  return {
    role: readableRole(place.role),
    referee: readableReferee(place.referee),
    leaving: place.leaving.map(({ bouts: had, ...one }) => ({
      ...readablePerson(one),
      bouts: had,
    })),
    own: place.own.map(({ bout, keeps }) => ({
      bout: plainText(bout),
      keeps: keeps.map((one) => readablePerson(one)),
    })),
    nobodyOn: bouts > 0 && place.nobodyOn.length === bouts ? 'every bout' : codes(place.nobodyOn),
    warnings: place.warnings.map(readableWarning),
  };
}

/** A `set_pool_crew` action in words, as the draft stored it. */
export function readableCrew(action: Action): ReadableDraftAction {
  const { data } = CREW.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  return {
    kind: 'set_pool_crew',
    tournament: shownName(data.name) ?? undefined,
    pool: shownName(data.pool) ?? undefined,
    places: data.places.map((place) => readablePlace(place, data.bouts)),
    unchanged: data.unchanged.map(({ role: own, referee }) => ({
      role: readableRole(own),
      referee: readableReferee(referee),
    })),
  };
}
