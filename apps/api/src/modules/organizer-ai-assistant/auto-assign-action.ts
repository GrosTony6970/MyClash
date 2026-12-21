/**
 * auto-assign-action.ts — `auto_assign_referees`, Claude's draft of the plan of auto-assign (slice S8;
 * rulings 1049, 1050, 1063.7, 1065). Marie says "fill the referees". The draft holds the plan by name:
 * for each Pool, round or bout where something changes, who takes each place and whom they replace; each
 * place that stays empty, with why; and how much is left as it is. Its entry is plugged into `ROW_KINDS`.
 *
 * The referee board makes the plan (`checkAutoAssign`) and writes it (`applyPreview`, one transaction,
 * 0338); the one checker (ADR-016) is in its engine, which puts nobody where a rule says no. The words and
 * the plan's key come from one read. One builder makes the action, for the tool and for Apply, and the two
 * are compared whole (`sameAction`): a referee, a bout, a start or a reason that moved, and the yes refuses
 * as "not as shown". The write takes the key too, and the board makes the plan once more: another one
 * refuses, and nothing is written.
 */
import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PlannedPlace, PlannedUnit } from '../referees/auto-assign-changes';
import {
  autoAssignFaults,
  MAX_PLACES_PER_PLAN,
  type AutoAssignDraft,
  type AutoAssignPlace,
  type AutoAssignUnit,
} from './auto-assign-draft';
import { EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import { LOCKED, refereeShown, type CrewRefusal } from './pool-crew-action';
import { sameAction } from './pool-round-action';
import { readMatches } from './readable-draft-reads';
import { readRosterGround, type RosterGround } from './referee-roster-ground';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';

type Action = Record<string, unknown>;

interface Ask {
  db: SupabaseClient;
  owners: Pick<RowOwners, 'qualifications' | 'refereeBoard'>;
  eventId: string;
}

const isMoved = ({ takes, leaves }: PlannedPlace): boolean => takes.length + leaves.length > 0;
/** What the words say of a unit: the places where somebody comes or goes, and those left empty. */
const placesSaid = ({ places }: PlannedUnit): PlannedPlace[] =>
  places.filter((place) => isMoved(place) || place.empty !== null);

/** One place of the plan by name, its bouts by their codes. */
function placeOf(
  ground: RosterGround,
  codeOf: (matchId: string) => string,
  { displayName, allowedSkillIds, takes, leaves, empty, isPartly }: PlannedPlace,
): AutoAssignPlace {
  const nameOf = (id: string) => ground.roleNames.get(id) ?? '';
  return {
    place: displayName,
    roles: allowedSkillIds.map(nameOf),
    takes: takes.map(({ personId, role, bouts }) => ({
      ...refereeShown(ground, personId),
      role: allowedSkillIds.length > 1 ? nameOf(role) : null,
      bouts: bouts && bouts.map(codeOf),
    })),
    leaves: leaves.map(({ personId }) => refereeShown(ground, personId)),
    empty,
    isPartly,
  };
}

/** By their start, those without one last. */
const byStart = (a: PlannedUnit, b: PlannedUnit): number =>
  (a.start ? Date.parse(a.start) : Infinity) - (b.start ? Date.parse(b.start) : Infinity) || 0;

/** Why a plan is no draft: nobody would come or go. The empty places are said, not their reasons. */
function nothingToDo(units: readonly PlannedUnit[]): string {
  if (units.length === 0) {
    return 'Nothing to do: no Pool, Swiss round or bracket bout waits for referees at this Event.';
  }
  const empty = units
    .flatMap(({ places }) => places)
    .filter((place) => place.empty !== null).length;
  const left =
    empty === 0
      ? ''
      : ` ${empty === 1 ? '1 place stays' : `${empty} places stay`} empty: the Referees page of MyClash says why.`;
  return `Nothing to do: auto-assign would change nobody.${left}`;
}

/** The `auto_assign_referees` action of the plan as it is now, or why there is none. */
export async function autoAssignAction({
  db,
  owners,
  eventId,
}: Ask): Promise<{ action: Action } | { refusal: CrewRefusal }> {
  const { plan, planKey, changes, locked } = await owners.refereeBoard.checkAutoAssign(eventId);
  if (locked) return { refusal: LOCKED };
  if (!changes) return { refusal: { message: nothingToDo(plan.units) } };
  const said = plan.units
    .map((unit) => ({ ...unit, places: placesSaid(unit) }))
    .filter((unit) => unit.places.length > 0)
    .sort(byStart);
  // The places the draft holds, as Apply's check counts them (`autoAssignFaults`, controller ruling K6).
  const places = said.reduce((sum, unit) => sum + unit.places.length, 0);
  if (places > MAX_PLACES_PER_PLAN) {
    return {
      refusal: {
        message: `This plan changes or leaves empty ${places} places, and one draft holds at most ${MAX_PLACES_PER_PLAN}. Fill them on the Referees page of MyClash.`,
      },
    };
  }
  const boutIds = said.flatMap((unit) =>
    unit.places.flatMap(({ takes }) => takes.flatMap(({ bouts }) => bouts ?? [])),
  );
  const [ground, bouts] = await Promise.all([
    readRosterGround(db, owners, eventId),
    readMatches(db, eventId, [...new Set(boutIds)]),
  ]);
  const codeOf = (matchId: string) => bouts.get(matchId)?.code ?? '';
  const units: AutoAssignUnit[] = said.map((unit) => ({
    unit: unit.unitName,
    start: unit.start,
    uncheckedFighters: unit.uncheckedFighters,
    places: unit.places.map((place) => placeOf(ground, codeOf, place)),
  }));
  const action: AutoAssignDraft = {
    kind: 'auto_assign_referees',
    planKey,
    units,
    unitsAsTheyAre: plan.units.length - said.length,
    keptByHand: plan.keptByHand,
    startedUnits: plan.startedUnits,
  };
  return { action };
}

async function autoAssignMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  owners: RowOwners,
): Promise<RowMisfit | null> {
  const built = await autoAssignAction({ db, owners, eventId });
  if ('action' in built) return sameAction(action, built.action) ? null : { changed: true };
  const { code, message } = built.refusal;
  return code ? { conflict: { code, message } } : { changed: true };
}

/**
 * Apply's write: the plan shown, by its key, or nothing. The race: a referee, a bout or a start that moves
 * since the last check. The board refuses it (`referee_plan_changed`), whole, and so does the draft.
 */
async function writePlan(
  { refereeBoard }: RowOwners,
  eventId: string,
  { planKey }: AutoAssignDraft,
): Promise<void> {
  try {
    await refereeBoard.applyPreview(eventId, { planKey });
  } catch (cause) {
    const isMovedSince =
      cause instanceof ConflictException &&
      (cause.getResponse() as { code?: unknown }).code === 'referee_plan_changed';
    throw isMovedSince ? eventChanged(EVENT_CHANGED_IN_APPLY) : cause;
  }
}

export const AUTO_ASSIGN_REFEREES: RowKind = {
  faults: autoAssignFaults,
  misfit: (db, eventId, action, owners) => autoAssignMisfit(db, eventId, action, owners),
  apply: (owners, eventId, _actorUserId, action) =>
    writePlan(owners, eventId, action as AutoAssignDraft),
};
