/**
 * referee-lock-draft.ts — `lock_referee_plan` and `unlock_referee_plan` as a draft stores them (slice S8,
 * ruling 1063.8): their shape, what the draft check refuses in them, and their words. What they do is
 * `referee-lock-action.ts`'s.
 */
import { createTranslator, messages } from '@myclash/i18n';
import { refereeReasonText } from '@myclash/rulesets/scheduling/referee-reason-text';
import type { ReadableDraftAction } from '@myclash/types';
import { z } from 'zod';
import { shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { storedReferee } from './pool-crew-draft';
import { shapeFaults } from './pool-round-action';

type Action = Record<string, unknown>;

const english = createTranslator(messages.en);

const count = z.number().int().min(0);
const LOCK = z.strictObject({
  kind: z.literal('lock_referee_plan'),
  duties: count.min(1),
  referees: count,
  /** Names the assignments counted: when others stand at the yes, it refuses. */
  dutiesKey: z.string().min(1),
  told: z.array(storedReferee),
  notTold: z.array(
    storedReferee.extend({ why: z.enum(['no_account', 'not_public', 'nothing_to_come']) }),
  ),
  dutiesNotPublic: count,
  emptyPlaces: count,
  /** The Impossible duties the yes sends all the same, each by the key the lock takes (ruling 138). */
  impossible: z.array(
    storedReferee.extend({
      key: z.string().min(1),
      unit: z.string(),
      role: z.string(),
      started: z.boolean(),
      reasons: z.array(z.strictObject({ code: z.string(), label: z.string() })).min(1),
    }),
  ),
});
export type LockDraft = z.infer<typeof LOCK>;

/** It names nobody: an unlock is no people draft. */
const UNLOCK = z.strictObject({
  kind: z.literal('unlock_referee_plan'),
  duties: count,
  referees: count,
});

export const lockFaults = (action: Action): string[] =>
  shapeFaults(LOCK, action, 'A referee lock draft');
export const unlockFaults = (action: Action): string[] =>
  shapeFaults(UNLOCK, action, 'A referee unlock draft');

/** A `lock_referee_plan` action in words, as the draft stored it. */
export function readableLock(action: Action): ReadableDraftAction {
  const { data } = LOCK.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  const { duties, referees, dutiesNotPublic, emptyPlaces } = data;
  return {
    kind: 'lock_referee_plan',
    duties,
    referees,
    told: data.told.map((person) => readablePerson(person)),
    notTold: data.notTold.map(({ why, ...person }) => ({ ...readablePerson(person), why })),
    dutiesNotPublic,
    emptyPlaces,
    impossible: data.impossible.map(({ unit, role, started, reasons, ...person }) => ({
      ...readablePerson(person),
      unit: shownName(unit) ?? undefined,
      role: shownName(role) ?? undefined,
      started,
      reasons: reasons.map(({ code, label }) => {
        const against = shownName(label) ?? '';
        const words = refereeReasonText(english, code as never, against);
        return { code, label: against, words };
      }),
    })),
  };
}

/** An `unlock_referee_plan` action in words, as the draft stored it. */
export function readableUnlock(action: Action): ReadableDraftAction {
  const { data } = UNLOCK.safeParse(action);
  return data ?? { kind: 'unsupported' };
}
