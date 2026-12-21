/**
 * referee-lock-action.ts — `lock_referee_plan` and `unlock_referee_plan`, Claude's drafts of the lock of
 * the Event's referees (slice S8; rulings 1049, 1050, 1063.8; ADR-019). Marie says "send it to them". The
 * draft holds how many assignments of how many referees are locked, who gets a message and who does not, by
 * name, and how many places are still empty. An unlock names nobody. Their entries are plugged into
 * `ROW_KINDS`.
 *
 * The lock's owner decides (`RefereeLockService`): over an Impossible duty it refuses, unless each one is
 * confirmed (ruling 138). So does the tool, which lists them in the checker's words. Only when the organiser
 * answered "send anyway" does the draft hold them, each by its key, and the lock is sent exactly those: a
 * new one, or a new reason on one of them, refuses. One builder makes the action for the tool and for
 * Apply, and the two are compared whole (`sameAction`): an assignment, an account or a Tournament's
 * publication that moved, and the yes refuses as "not as shown".
 */
import { ConflictException } from '@nestjs/common';
import { createTranslator, messages } from '@myclash/i18n';
import { refereeReasonsText } from '@myclash/rulesets/scheduling/referee-reason-text';
import type { DraftReport } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { personWords, shownName } from '../persons/person-by-name';
import type { ImpossibleDuty, LockCheck } from '../referees/referee-lock.service';
import { EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import { refereeShown } from './pool-crew-action';
import type { CrewPerson } from './pool-crew-draft';
import { sameAction } from './pool-round-action';
import { lockFaults, unlockFaults, type LockDraft } from './referee-lock-draft';
import { readRosterGround, type RosterGround } from './referee-roster-ground';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';

type Action = Record<string, unknown>;
type Built = { action: Action } | { refusal: string };

const english = createTranslator(messages.en);

interface Ask {
  db: SupabaseClient;
  owners: Pick<RowOwners, 'qualifications' | 'refereeLock'>;
  eventId: string;
}

/** One Impossible duty by name, with the key that confirms it. */
function impossibleOf(ground: RosterGround, duty: ImpossibleDuty): LockDraft['impossible'][number] {
  return {
    ...refereeShown(ground, duty.personId),
    key: duty.key,
    unit: duty.unitName,
    role: ground.roleNames.get(duty.role) ?? '',
    started: duty.progress === 'started',
    reasons: duty.reasons
      .filter(({ level }) => level === 'impossible')
      .map(({ code, against }) => ({ code, label: against?.label ?? '' })),
  };
}

const whoOf = ({ name = 'A referee whose name cannot be shown', club }: CrewPerson): string =>
  personWords(club === undefined ? { name } : { name, club });

/** Why nothing is locked: each Impossible duty in the checker's words, and the two ways on. */
function impossibleRefusal(impossible: LockDraft['impossible']): string {
  const each = impossible.map(({ unit, role, started, reasons, ...person }) => {
    const where = [
      shownName(role) ?? 'a role with no name',
      shownName(unit) ?? 'a unit with no name',
    ];
    const why = refereeReasonsText(
      english,
      reasons.map(({ code, label }) => ({ code: code as never, label: shownName(label) ?? '' })),
    );
    const late = started ? ' Some of its bouts have started: only the others can change.' : '';
    return `${whoOf(person)} (${where.join(', ')}): ${why}.${late}`;
  });
  const [breaks, them] =
    impossible.length === 1
      ? ['1 assignment breaks', 'it']
      : [`${impossible.length} assignments break`, 'them'];
  return (
    `Nothing is locked: ${breaks} a rule that has no exception. ${each.join(' ')} Change ${them} first, with ` +
    'draft_pool_crew or on the Referees page of MyClash. Or ask the person whether to send anyway: only ' +
    'when they answer yes to that, ask again with `sendAnyway`: true.'
  );
}

/** By name, so that the same people are always said in the same order. */
const byName = (a: CrewPerson, b: CrewPerson): number =>
  (a.name ?? '').localeCompare(b.name ?? '', 'en') || (a.personId < b.personId ? -1 : 1);

function lockOf(
  ground: RosterGround,
  check: LockCheck,
  impossible: LockDraft['impossible'],
): LockDraft {
  const people = check.people.map(({ personId, told }) => ({
    told,
    person: refereeShown(ground, personId),
  }));
  return {
    kind: 'lock_referee_plan',
    duties: check.duties,
    referees: check.referees,
    dutiesKey: check.dutiesKey,
    told: people.flatMap(({ told, person }) => (told === true ? [person] : [])).sort(byName),
    notTold: people
      .flatMap(({ told, person }) => (told === true ? [] : [{ ...person, why: told }]))
      .sort(byName),
    dutiesNotPublic: check.dutiesNotPublic,
    emptyPlaces: check.emptyPlaces,
    impossible,
  };
}

/** The `lock_referee_plan` action on the Event as it is now, or why there is none. */
export async function lockAction(
  { db, owners, eventId }: Ask,
  { sendAnyway }: { sendAnyway: boolean },
): Promise<Built> {
  const check = await owners.refereeLock.checkLock(eventId);
  if (check.duties === 0) {
    const { isLocked } = await owners.refereeLock.checkUnlock(eventId);
    return {
      refusal: isLocked
        ? 'Nothing to lock: the referees are locked already, and were told then.'
        : 'Nothing to lock: nobody has an assignment at this Event yet.',
    };
  }
  const ground = await readRosterGround(db, owners, eventId);
  const impossible = check.impossible.map((duty) => impossibleOf(ground, duty));
  if (impossible.length > 0 && !sendAnyway) return { refusal: impossibleRefusal(impossible) };
  if (impossible.length === 0 && sendAnyway) {
    return {
      refusal:
        'No assignment breaks a rule that has no exception, so there is nothing to send anyway: ask ' +
        'again without `sendAnyway`.',
    };
  }
  return { action: lockOf(ground, check, impossible) };
}

/** The `unlock_referee_plan` action on the Event as it is now, or why there is none. */
export async function unlockAction({
  owners,
  eventId,
}: Pick<Ask, 'owners' | 'eventId'>): Promise<Built> {
  const { duties, referees, isLocked } = await owners.refereeLock.checkUnlock(eventId);
  return isLocked
    ? { action: { kind: 'unlock_referee_plan', duties, referees } }
    : { refusal: 'Nothing to unlock: the referees are not locked at this Event.' };
}

const misfitOf = (action: Action, built: Built): RowMisfit | null =>
  'action' in built && sameAction(action, built.action) ? null : { changed: true };

/**
 * Apply's lock, over exactly the Impossible duties shown. The race: one that comes, or a lock by hand that
 * lands, since the last check. The owner refuses the first (`referee_lock_impossible`); after the second it
 * finds nothing to confirm and tells nobody. Both times the draft refuses, and the other lock told them.
 */
async function writeLock(
  { refereeLock }: RowOwners,
  eventId: string,
  { impossible }: LockDraft,
): Promise<DraftReport> {
  const locked = await refereeLock
    .lock(
      eventId,
      impossible.map(({ key }) => key),
    )
    .catch((cause: unknown) => {
      // Its answer lists duties by their ids: ours says that it changed.
      throw cause instanceof ConflictException ? eventChanged(EVENT_CHANGED_IN_APPLY) : cause;
    });
  if (locked.confirmed === 0) throw eventChanged(EVENT_CHANGED_IN_APPLY);
  return { done: [], skipped: [], notSaved: [], lock: { notTold: locked.notTold } };
}

export const LOCK_REFEREE_PLAN: RowKind = {
  faults: lockFaults,
  misfit: async (db, eventId, action, owners) => {
    const sendAnyway = (action as LockDraft).impossible.length > 0;
    return misfitOf(action, await lockAction({ db, owners, eventId }, { sendAnyway }));
  },
  apply: (owners, eventId, _actorUserId, action) => writeLock(owners, eventId, action as LockDraft),
};

export const UNLOCK_REFEREE_PLAN: RowKind = {
  faults: unlockFaults,
  misfit: async (_db, eventId, action, owners) =>
    misfitOf(action, await unlockAction({ owners, eventId })),
  apply: async ({ refereeLock }, eventId) => {
    const { reopened } = await refereeLock.unlock(eventId);
    // Unlocked by hand since the last check.
    if (reopened === 0) throw eventChanged(EVENT_CHANGED_IN_APPLY);
  },
};
