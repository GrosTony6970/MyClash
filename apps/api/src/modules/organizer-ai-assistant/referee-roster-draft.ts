/**
 * referee-roster-draft.ts — the `update_referees` action as a draft stores it (slice S8, ruling 1063):
 * its shape, what the draft check refuses in it, and its words. What it does is
 * `referee-roster-action.ts`'s.
 */
import type { ReadableDraftAction, ReadableRefereeDay } from '@myclash/types';
import { z } from 'zod';
import { shownName } from '../persons/person-by-name';
import { availabilityDaysSchema, type AvailabilityDay } from '../referees/referee-availability';
import { readablePerson } from './draft-report';
import { shapeFaults } from './pool-round-action';

type Action = Record<string, unknown>;

/** At most this many people in one draft: each is asked of the owners on their own. */
export const MAX_REFEREES_PER_DRAFT = 60;

const shown = {
  personId: z.uuid(),
  name: z.string().min(1),
  club: z.string().nullable().optional(),
};
const day = z.union([
  z.strictObject({ date: z.iso.date(), fromMinute: z.null(), toMinute: z.null() }),
  z.strictObject({ date: z.iso.date(), fromMinute: z.number().int(), toMinute: z.number().int() }),
]);
const role = z.strictObject({ id: z.string().min(1), name: z.string() });
const ROSTER = z.strictObject({
  kind: z.literal('update_referees'),
  changes: z.array(
    z.strictObject({
      ...shown,
      added: z.boolean(),
      /** Added only: the names of the roles they have from an earlier time on the list. */
      rolesHeld: z.array(z.string()),
      roles: z.array(role),
      /** `ask`: the days as the write takes them; `before` and `after`: as they are stored. */
      days: z
        .strictObject({
          ask: availabilityDaysSchema,
          before: z.array(day),
          after: z.array(day),
          dutiesOutside: z.number().int().min(0),
        })
        .nullable(),
    }),
  ),
  off: z.array(z.strictObject({ ...shown, duties: z.number().int().min(0) })),
  /** Whoever was named and is already as asked, with what was asked: Apply asks again. */
  unchanged: z.array(
    z.strictObject({
      ...shown,
      roles: z.array(z.string()),
      days: availabilityDaysSchema.nullable(),
    }),
  ),
});
export type RosterDraft = z.infer<typeof ROSTER>;
export type RosterChange = RosterDraft['changes'][number];
export type DaysAsked = z.infer<typeof availabilityDaysSchema>;

/** Nobody twice, somebody at least, and not too many. The ids and the texts are never quoted. */
export function rosterFaults(action: Action): string[] {
  const shape = shapeFaults(ROSTER, action, 'A referee list draft');
  if (shape.length > 0) return shape;
  const { changes, off, unchanged } = action as RosterDraft;
  const ids = [...changes, ...off, ...unchanged].map(({ personId }) => personId);
  return [
    ...(changes.length + off.length > 0 ? [] : ['A referee list draft changes somebody']),
    ...(new Set(ids).size === ids.length ? [] : ['Nobody is twice in one referee list draft']),
    ...(ids.length <= MAX_REFEREES_PER_DRAFT
      ? []
      : [`At most ${MAX_REFEREES_PER_DRAFT} people in one draft`]),
  ];
}

/** Minutes into a day as an hour of it: `09:00`, and `24:00` for its end. */
const clock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Stored days as the words show them. */
export const readableDays = (days: readonly AvailabilityDay[]): ReadableRefereeDay[] =>
  days.map(({ date, fromMinute, toMinute }) =>
    fromMinute === null ? { date } : { date, from: clock(fromMinute), to: clock(toMinute) },
  );

/** The names of roles, but one that cannot be shown. */
const roleNames = (names: readonly string[]) =>
  names.map(shownName).filter((name): name is string => name !== null);

/** An `update_referees` action in words, as the draft stored it. */
export function readableRoster(action: Action): ReadableDraftAction {
  const { data } = ROSTER.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  return {
    kind: 'update_referees',
    changes: data.changes.map(({ added, rolesHeld, roles, days, ...person }) => ({
      ...readablePerson(person),
      added,
      rolesHeld: roleNames(rolesHeld),
      roles: roleNames(roles.map(({ name }) => name)),
      ...(days
        ? {
            days: {
              before: readableDays(days.before),
              after: readableDays(days.after),
              dutiesOutside: days.dutiesOutside,
            },
          }
        : {}),
    })),
    off: data.off.map(({ duties, ...person }) => ({ ...readablePerson(person), duties })),
    unchanged: data.unchanged.map((person) => readablePerson(person)),
  };
}
