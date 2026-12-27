import { ConflictException, Logger } from '@nestjs/common';
import type { SupabaseService } from '../supabase/supabase.service';
import { hasBeenFought } from '../matches/fought-match';
import { sidesOf } from '../matches/bout-sides';
import { bracketBoutLabel, type MedalRounds } from './bracket-bout-label';
import { loadPhase } from './bracket-downstream';
import { matchRulesetForPhase, restampAfterInsert } from './match-ruleset';
import type { SideColumns } from '../matches/winner-columns';
import { boutSidesOfSlot, clearedSeat, holdsEntrants, type SlotSides } from './seat-columns';
import { databaseFailed, isUniqueViolation } from '../../common/database-failed';

/**
 * "What should this slot's `matches` row say?", answered in one place.
 *
 * The row used to have two writers and a hole between them. `overrideSlot`
 * forked on the tri-state it receives: a `null` on EITHER side blanked the row
 * and returned, so a PATCH that swapped one fighter for another dropped the new
 * one; anything else went to a create-if-missing that returned early whenever a
 * row existed, so a blanked row could never be refilled. Neither branch could
 * reach the code that writes registrations into an existing row.
 *
 * Split out of BracketAdvanceService for the same reason `bracket-downstream.ts`
 * was — the service was over the file-length budget — and the split falls along
 * the same seam: one question, one owner.
 */

type Client = SupabaseService['service'];

const logger = new Logger('BracketMatchSync');

/** A slot and its sides: each a Registration or a team (0282). */
export interface SyncableSlot extends SlotSides {
  id: string;
  phase_id: string;
  round: number;
  position: number;
  source_b_type: string;
}

export interface SlotMatch extends SideColumns {
  id: string;
  status: string;
  started_at: string | null;
}

/**
 * The live (non-voided) matches row for a slot, if any. A failed read is a fault, never "no bout":
 * the question asked before a slot is written (`assertSlotMatchRewritable`) would let the slot of a
 * started bout move.
 */
export async function loadSlotMatch(supabase: Client, slotId: string): Promise<SlotMatch | null> {
  // `.limit(1)` before `.maybeSingle()`: pre-0094 data can carry two non-voided
  // rows for one slot, and a bare maybeSingle ERRORS on that — which the old
  // idempotency probe turned into `existing = null`, then INSERTed straight
  // into the unique index.
  const { data, error } = await supabase
    .from('matches')
    .select(
      'id, status, started_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id',
    )
    .eq('bracket_slot_id', slotId)
    .not('status', 'eq', 'voided')
    .limit(1)
    .maybeSingle();
  if (error) throw databaseFailed('the read of matches', error);
  return (data as SlotMatch | null) ?? null;
}

/** True once a bout is in play or decided — its pairing is no longer ours. */
export function hasStarted(match: SlotMatch): boolean {
  return hasBeenFought(match.status, match.started_at);
}

/**
 * Refuse an operator slot edit whose match is already under way.
 *
 * Called BEFORE the slot is written, so a refusal cannot leave the slot changed
 * and the match not. There is no transaction through supabase-js; ordering is
 * the whole guarantee.
 */
export async function assertSlotMatchRewritable(supabase: Client, slotId: string): Promise<void> {
  const match = await loadSlotMatch(supabase, slotId);
  if (match && hasStarted(match)) {
    throw new ConflictException(
      `Match ${match.id} has already started — clear its result before changing the slot`,
    );
  }
}

/**
 * Make the matches row describe the slot as it is NOW.
 *
 * Never deletes and never voids. The row may carry an operator-placed `lice_id`
 * + `scheduled_at` from bracket generation, so a cleared side is an UPDATE to
 * null — removing the row would drop the chip off the schedule grid and lose
 * that placement.
 *
 * `onStarted` differs by caller on purpose: advancement is automatic and runs
 * inside a catch that only logs, so a started bout must be skipped rather than
 * abort the other downstream slots in its loop; an operator clicked Save, so
 * they get a 409.
 *
 * True when it changed the row or made it. A bout that already holds the slot's two entrants, in
 * either colour order, is not written (`writeSides`, ruling 1398): its colours stay.
 */
export async function syncMatchToSlot(
  supabase: Client,
  slot: SyncableSlot,
  opts: { onStarted: 'skip' | 'throw' },
): Promise<boolean> {
  // Byes never get a match — the generator says there is no bout here, and an
  // operator writing a side onto a bye slot must not conjure one.
  if (slot.source_b_type === 'bye') return false;

  const existing = await loadSlotMatch(supabase, slot.id);

  if (existing && hasStarted(existing)) {
    if (opts.onStarted === 'throw') {
      throw new ConflictException(
        `Match ${existing.id} has already started — clear its result before changing the slot`,
      );
    }
    logger.warn(
      `Slot ${slot.id} changed while match ${existing.id} is ${existing.status} — row left alone`,
    );
    return false;
  }

  if (existing) {
    return writeSides(supabase, existing, boutSidesOfSlot(slot));
  }

  // No row yet: only worth creating once both sides are known, by side (a team bout's
  // Registration ids are null).
  const sides = sidesOf(boutSidesOfSlot(slot));
  if (!sides.red || !sides.blue) return false;
  return insertMatchForSlot(supabase, slot, opts);
}

/**
 * A populate's half: the sides it knows, on the slot's live bout, or the bout it makes (`toMake`,
 * when both sides are known) where the slot has none. A bout made meanwhile by another populate or
 * by an advance is the slot's bout. True when it changed a bout or made one.
 *
 * A bout started since the populate's own started check (a tablet pressed Start in between) is
 * left as it is and logged, as `syncMatchToSlot` skips one: its Fighters are no longer ours to move.
 */
export async function seatSlotMatch(
  supabase: Client,
  slotId: string,
  sides: Partial<SideColumns>,
  toMake: Record<string, unknown> | null,
): Promise<boolean> {
  const bout = await loadSlotMatch(supabase, slotId);
  if (bout && hasStarted(bout)) {
    logger.warn(`Slot ${slotId} seated while match ${bout.id} is ${bout.status} — row left alone`);
    return false;
  }
  if (bout) return writeSides(supabase, bout, sides);
  if (!toMake) return false;
  const { error } = await supabase.from('matches').insert(toMake);
  if (!error) return true;
  const meanwhile = isUniqueViolation(error) ? await loadSlotMatch(supabase, slotId) : null;
  if (!meanwhile) throw databaseFailed('the write of matches', error);
  logger.log(`Slot ${slotId} match created concurrently — seating it`);
  return writeSides(supabase, meanwhile, sides);
}

/**
 * The write that seats a slot's live bout: a fill's (`seatSlotMatch`), and every advance's and slot
 * override's (`syncMatchToSlot`). True when it changed an entrant. One other write touches a bout's
 * colours: when its feeding bout is reset, `clearDependentPairing` (`bracket-dependents.ts`) clears
 * both colours.
 *
 * Ruling 1398: a write that seats both colours on a bout that already holds those two entrants, in
 * either colour order, is not made, so a colour swap an organiser made (0294) stays. Only a change
 * of entrant writes the colours, in slot order. The swap moved every per-colour column of the bout
 * (scores, hits, stamps); writing the ids back alone would part them from those.
 *
 * A write that seats one colour only (the other fed by a bout, or emptied) also clears the other
 * colour where the bout holds that same entrant: a swapped bout keeps her there, so the write alone
 * would give her both colours.
 */
async function writeSides(supabase: Client, bout: SlotMatch, sides: Partial<SideColumns>) {
  const seated = sidesOf(sides);
  if (seated.red && seated.blue && holdsEntrants(bout, sides)) return false;
  const write = { ...sides, ...twinCleared(bout, sides) };
  const { error } = await supabase.from('matches').update(write).eq('id', bout.id);
  if (error) throw databaseFailed('the write of matches', error);
  return !holdsEntrants(bout, write);
}

/** The colour a write does not name, cleared when the bout holds there the entrant it seats. */
function twinCleared(bout: SlotMatch, sides: Partial<SideColumns>): Partial<SideColumns> {
  const seated = sidesOf(sides);
  const named = (colour: 'red' | 'blue') =>
    `${colour}_registration_id` in sides || `${colour}_team_id` in sides;
  const held = sidesOf({ ...bout });
  if (seated.red && !named('blue') && held.blue === seated.red) return clearedSeat('blue');
  if (seated.blue && !named('red') && held.red === seated.blue) return clearedSeat('red');
  return {};
}

/** The label of a bout made after its bracket: the reset of a grand final, above all (`bracketBoutLabel`). */
async function labelOfSlot(supabase: Client, slot: SyncableSlot): Promise<string> {
  const phase = await loadPhase(supabase, slot.phase_id);
  return bracketBoutLabel(String(phase?.type), (phase?.config_json ?? {}) as MedalRounds, slot);
}

/**
 * Create the slot's matches row, converging rather than throwing on a race.
 *
 * The old INSERT never checked its error at all, so a 23505 from a concurrent
 * advance was swallowed and still logged "Created match for bracket slot X" — a
 * write that never happened, reported as one that did.
 */
async function insertMatchForSlot(
  supabase: Client,
  slot: SyncableSlot,
  opts: { onStarted: 'skip' | 'throw' },
): Promise<boolean> {
  const { error } = await supabase.from('matches').insert({
    phase_id: slot.phase_id,
    bracket_slot_id: slot.id,
    ...boutSidesOfSlot(slot),
    status: 'scheduled',
    red_score: 0,
    blue_score: 0,
    match_number_label: await labelOfSlot(supabase, slot),
    // Tournament's ruleset, not a hardcoded TF_v1 — scoring reads the bout's copy.
    ...(await matchRulesetForPhase(supabase, slot.phase_id)),
  });
  if (!error) {
    logger.log(`Created match for bracket slot ${slot.id}`);
    await restampAfterInsert(supabase, { phaseId: slot.phase_id }, logger);
    return true;
  }
  // Somebody else inserted first (`matches_bracket_slot_id_active_uniq`). Sync to their row — the
  // recursion terminates because that row now exists.
  if (isUniqueViolation(error)) {
    logger.log(`Slot ${slot.id} match created concurrently — syncing to it`);
    return syncMatchToSlot(supabase, slot, opts);
  }
  throw databaseFailed('the write of matches', error);
}
