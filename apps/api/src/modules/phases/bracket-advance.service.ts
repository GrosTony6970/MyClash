import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sideKey } from '@myclash/types/side-key';
import type { EntrantKind } from '../events/tournament-kind';
import { sidesOf } from '../matches/bout-sides';
import { SupabaseService } from '../supabase/supabase.service';
import {
  buildSelfRef,
  grandFinalEndsBracket,
  isGrandFinalWithReset,
  resolveLoser,
  type PhaseConfig,
} from './bracket-refs';
import {
  clearDownstreamOf,
  findDownstreamMatchIds,
  kindOfPhase,
  loadMatch,
  loadPhase,
  loadSlot,
  retractGrandFinalReset,
} from './bracket-downstream';
import {
  assertSlotMatchRewritable,
  syncMatchToSlot,
  type SyncableSlot,
} from './bracket-match-sync';
import {
  clearedSeat,
  seatColumns,
  sidesOfSlot,
  type SeatColumns,
  type SlotSides,
} from './seat-columns';
import { fedColumns, startedDownstream, type FedMode, type FedRefs } from './bye-follow';
import { databaseFailed } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';

@Injectable()
export class BracketAdvanceService {
  private readonly logger = new Logger(BracketAdvanceService.name);

  constructor(private readonly supabase: SupabaseService) {}

  // ── Public entry points ───────────────────────────────────────────────────

  /** True when it changed the bracket; false too when it failed, which is logged. */
  async onMatchCompleted(matchId: string): Promise<boolean> {
    try {
      const match = await this.loadMatch(matchId);
      // The winner by side: a Registration or a team. A bout with no winner does not advance.
      const winner = match ? sideKey(match.winner_registration_id, match.winner_team_id) : null;
      if (!match?.bracket_slot_id || !winner) return false;

      const slot = await this.loadSlot(match.bracket_slot_id);
      if (!slot) return false;

      const phase = await this.loadPhase(slot.phase_id);
      if (!phase) return false;

      const config = (phase.config_json ?? {}) as PhaseConfig;
      if (config.autoAdvance === false) return false;

      // Not merely skipped — UN-MADE. The reset slot is the one slot with no
      // generation-time placeholder, so when the losers-bracket entrant wins it
      // the match row is created on demand; changing that result to a
      // winners-bracket win used to leave the row behind as a bout that can
      // never legitimately be played. Failures are swallowed by the catch
      // below, so the worst case is the phantom surviving with an error logged
      // — never worse than the bare return was.
      if (grandFinalEndsBracket(phase.type as string, config, slot, match)) {
        return await retractGrandFinalReset(this.supabase.service, matchId);
      }

      const selfRef = buildSelfRef(slot.round, slot.position, phase.type as string, config);
      // Who lost is the bout's other side: its two sides are who fought it. The slot can name
      // another, a reserve's seat cut short (`MatchForfeitsService.seatReserve`), and an entrant who
      // never fought is not sent on as its loser. A bout with a side empty asks its SLOT — populate
      // and advancement both write it before the matches row, so the row can lag. Reading the
      // pairing from the match alone is what froze play-in double elims: the seeded side was null
      // there, so the loser resolved to null and nothing was ever fed into the losers bracket. Each
      // side by its key.
      const slotSides = sidesOfSlot(slot);
      const boutSides = sidesOf(match);
      const whole = boutSides.red !== null && boutSides.blue !== null;
      const loser = whole
        ? resolveLoser(winner, boutSides.red, boutSides.blue)
        : resolveLoser(winner, slotSides.a ?? boutSides.red, slotSides.b ?? boutSides.blue);

      return await this.advanceFromSlot(slot.phase_id, kindOfPhase(phase), selfRef, winner, loser);
    } catch (err) {
      this.logger.error(`Bracket advance failed for match ${matchId}: ${logReason(err)}`);
      return false;
    }
  }

  /**
   * Does this bout's stored result ask for a second grand final? True for the
   * grand final of a bracket with a reset, unless the winners' side won it.
   * Advancing from it MAKES that bout, so a caller that must not make one asks
   * first (ruling 230).
   */
  async asksForGrandFinalReset(matchId: string): Promise<boolean> {
    const match = await this.loadMatch(matchId);
    if (!match?.bracket_slot_id) return false;
    const slot = await this.loadSlot(match.bracket_slot_id);
    if (!slot) return false;
    const phase = await this.loadPhase(slot.phase_id);
    if (!phase) return false;
    const config = (phase.config_json ?? {}) as PhaseConfig;
    return (
      isGrandFinalWithReset(phase.type as string, config, slot) &&
      !grandFinalEndsBracket(phase.type as string, config, slot, match)
    );
  }

  /** The matches this one feeds. See bracket-downstream.ts for the ref algebra. */
  async findDownstreamMatchIds(matchId: string): Promise<string[]> {
    return findDownstreamMatchIds(this.supabase.service, matchId);
  }

  /** Un-resolve the sides this match feeds, so advancement can fill them again. */
  async clearDownstreamOf(matchId: string): Promise<void> {
    return clearDownstreamOf(this.supabase.service, matchId);
  }

  /**
   * Called after seeds are populated at bracket generation time — advances bye slots immediately.
   * The seeded side of a bye is side A, a Registration or a team. Round 2 follows the fill
   * (`'follow-seed'`): the side a bye feeds takes its seed holder, replacing another entrant, and
   * is emptied when the fill left the bye's seed empty; a side whose bout has started is left.
   *
   * A failure reaches the caller (ruling 1162): the populate's. An organiser's click gets an error
   * and retries; the auto-populate after the last Pool bout reports it and tells the organisers
   * (ruling 1176). Swallowed here, the bye fighters waited with nobody told.
   *
   * True when it changed the bracket.
   */
  async advanceByeSlots(phaseId: string): Promise<boolean> {
    try {
      const { data: byeSlots, error } = await this.supabase.service
        .from('bracket_slots')
        .select('id, round, position, source_b_type, registration_a_id, team_a_id')
        .eq('phase_id', phaseId)
        .eq('source_b_type', 'bye');
      // A fault is not "no bye": the byes would never advance.
      if (error) throw databaseFailed('the read of bracket_slots', error);

      if (!byeSlots?.length) return false;

      const phase = await this.loadPhase(phaseId);
      if (!phase) return false;

      const config = (phase.config_json ?? {}) as PhaseConfig;
      const kind = kindOfPhase(phase);

      let moved = false;
      for (const slot of byeSlots) {
        const s = slot as {
          round: number;
          position: number;
          registration_a_id: string | null;
          team_a_id: string | null;
        };
        const seeded = sideKey(s.registration_a_id, s.team_a_id);
        const selfRef = buildSelfRef(s.round, s.position, phase.type as string, config);
        const fed = await this.advanceFromSlot(phaseId, kind, selfRef, seeded, null, 'follow-seed');
        if (fed) moved = true;
      }
      return moved;
    } catch (err) {
      this.logger.error(`Bye advancement failed for phase ${phaseId}: ${logReason(err)}`);
      throw err;
    }
  }

  // ── Override slot (called from bracket-slots.controller) ─────────────────

  /**
   * Per side: an entrant to place, `null` to clear the side (both its columns), `undefined` to
   * leave it unchanged.
   */
  async overrideSlot(
    slotId: string,
    sideA: SlotEntrant | null | undefined,
    sideB: SlotEntrant | null | undefined,
  ): Promise<void> {
    this.logger.log(
      `overrideSlot slot=${slotId} a=${describeSide(sideA)} b=${describeSide(sideB)}`,
    );

    const updates = { ...seatUpdate('a', sideA), ...seatUpdate('b', sideB) };
    if (Object.keys(updates).length === 0) return;

    // Refuse BEFORE writing the slot, not after. The sync below throws on a
    // bout already under way, and doing that after the slot write would leave
    // the slot changed and the match not — a split-brain in the opposite
    // direction to the one this method exists to fix. No transaction is
    // available through supabase-js, so ordering is the whole guarantee.
    await assertSlotMatchRewritable(this.supabase.service, slotId);

    // Fail loud: production trace showed manual-assign PATCHes returning
    // 200 with no row actually persisted because the supabase result was
    // not inspected. `select().maybeSingle()` returns the updated row (1)
    // or null (0) — null + null-error means the WHERE clause matched
    // nothing, supabase error means the DB rejected the write (e.g. FK
    // violation on a stale registration id).
    const { data: persisted, error: updateError } = await this.supabase.service
      .from('bracket_slots')
      .update(updates)
      .eq('id', slotId)
      .select('id, registration_a_id, registration_b_id, team_a_id, team_b_id')
      .maybeSingle();
    if (updateError) throw databaseFailed('the write of bracket_slots', updateError);
    if (!persisted) throw new NotFoundException(`Bracket slot ${slotId} not found`);
    const stored = sidesOfSlot(persisted as SlotSides);
    this.logger.log(
      `overrideSlot persisted slot=${slotId} a=${stored.a ?? 'null'} b=${stored.b ?? 'null'}`,
    );

    const slot = await this.loadSlot(slotId);
    if (!slot) return;

    // One call, both directions. This used to fork: `null` on EITHER side ran
    // deleteUnstartedMatch and returned, so a single PATCH that swapped one
    // fighter for another (clear A, set B) blanked the row and dropped B on the
    // floor; anything else ran createMatchIfReady, which returns early when a
    // row already exists, so putting a fighter back into a cleared slot left
    // the match showing nobody. Neither branch could reach the only code that
    // writes registrations into an existing matches row.
    await syncMatchToSlot(this.supabase.service, slot, { onStarted: 'throw' });
  }

  // ── Core advance logic ────────────────────────────────────────────────────

  /**
   * Fill the sides this result feeds. `winner` and `loser` are side keys (`sideKey`); each is
   * written into the columns of the Tournament's kind (`seatColumns`), the other kind cleared.
   * `mode` says which sides are written (`FedMode`, `bye-follow.ts`). True when a slot or its
   * bout changed.
   */
  private async advanceFromSlot(
    phaseId: string,
    kind: EntrantKind,
    selfRef: string,
    winner: string | null,
    loser: string | null,
    mode: FedMode = 'fill-empty',
  ): Promise<boolean> {
    const fed: FedRefs = {
      winnerRef: `winner of ${selfRef}`,
      loserRef: `loser of ${selfRef}`,
      winner,
      loser,
    };
    const { winnerRef, loserRef } = fed;

    const { data: downstream, error } = await this.supabase.service
      .from('bracket_slots')
      .select(
        'id, round, position, phase_id, source_a_type, source_a_ref, source_b_type, source_b_ref, registration_a_id, registration_b_id, team_a_id, team_b_id',
      )
      .eq('phase_id', phaseId)
      .or(
        `source_a_ref.eq.${winnerRef},source_b_ref.eq.${winnerRef},source_a_ref.eq.${loserRef},source_b_ref.eq.${loserRef}`,
      );

    // A blip is not "nothing fed": the advance would end in silence.
    if (error) throw databaseFailed('the read of bracket_slots', error);
    if (!downstream?.length) return false;

    let moved = false;
    for (const rawSlot of downstream) {
      const ds = rawSlot as DownstreamSlotRow;
      let updated: DownstreamSlotRow = ds;
      let changed = false;

      // Sides A and B are resolved INDEPENDENTLY. They used to share one
      // if/else-if chain, which wrote at most one side per call — fine for
      // every slot whose two sides come from two different upstream matches,
      // which is all of them but one. The grand-final reset takes BOTH sides
      // from the grand final (`loser of GF` and `winner of GF`), so the chain
      // filled side A, exited, and left side B unresolved forever: the reset
      // could never be played, and with it sitting at the bracket's highest
      // round the tournament stayed permanently undecided.
      //
      // Within a side the two branches stay mutually exclusive — a ref cannot
      // be both the winner and the loser of the same match. Each write goes
      // through writeSlotSide so a failed write throws rather than silently
      // corrupting the in-memory slot handed to `syncMatchToSlot`.
      for (const seat of ['a', 'b'] as const) {
        const columns = fedColumns(kind, ds, seat, fed, mode);
        if (columns === null) continue;
        // A side that holds someone (`'follow-seed'` only) changes only while its bout waits.
        if (
          sidesOfSlot(ds)[seat] !== null &&
          (await startedDownstream(this.supabase.service, ds.id))
        ) {
          this.logger.warn(`Slot ${ds.id} side ${seat}: round 2 left: its bout has started`);
          continue;
        }
        await this.writeSlotSide(ds.id, columns);
        updated = { ...updated, ...columns };
        changed = true;
        moved = true;
      }
      // A bye with no seed moves nobody: its next bout follows only a side it cleared.
      if (winner === null && !changed) continue;

      // The slot as it now stands, handed to the ONE owner of its matches row.
      // `onStarted: 'skip'` because advancement is automatic and this loop
      // serves several downstream slots — throwing on one bout already under
      // way would abandon the others. `overrideSlot` passes 'throw': an
      // operator clicked Save and deserves the 409.
      if (await syncMatchToSlot(this.supabase.service, updated, { onStarted: 'skip' }))
        moved = true;
    }
    return moved;
  }

  /**
   * Persist a winner/loser propagation onto one side of a downstream
   * slot, asserting the row was actually modified. The pre-fix code
   * issued `update(...).eq(...)` with no `.select()` and no `error`
   * check, so an FK violation or a stale slot id (e.g. the downstream
   * row was deleted between the SELECT in advanceFromSlot and this
   * write) silently no-op'd and corrupted the in-memory state that is
   * then handed to `syncMatchToSlot`.
   *
   * SLOT ONLY. This used to push the registration into the matches row too,
   * which made it a second writer of that row — and one with no started-guard,
   * so re-advancing into a bout already in play (an override on the feeder
   * clears and re-advances) rewrote a running match's fighters underneath the
   * referee. `syncMatchToSlot` owns the row, and refuses that.
   *
   * Both columns of the side (`seatColumns`), so a rewrite never leaves the other kind behind.
   */
  private async writeSlotSide(
    slotId: string,
    columns: SeatColumns<'a'> | SeatColumns<'b'>,
  ): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('bracket_slots')
      .update(columns)
      .eq('id', slotId)
      .select('id')
      .maybeSingle();
    if (error) throw databaseFailed('the write of bracket_slots', error);
    if (!data) throw new NotFoundException(`Bracket slot ${slotId} not found`);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private loadMatch(matchId: string) {
    return loadMatch(this.supabase.service, matchId);
  }

  private loadSlot(slotId: string) {
    return loadSlot(this.supabase.service, slotId);
  }

  private loadPhase(phaseId: string) {
    return loadPhase(this.supabase.service, phaseId);
  }
}

/** An entrant an operator puts on one side of a slot: a Registration or a team. */
export interface SlotEntrant {
  kind: EntrantKind;
  id: string;
}

/** The columns an override writes for one side: none when the side is left unchanged. */
function seatUpdate(seat: 'a' | 'b', side: SlotEntrant | null | undefined) {
  if (side === undefined) return {};
  return side === null ? clearedSeat(seat) : seatColumns(side.kind, seat, side.id);
}

const describeSide = (side: SlotEntrant | null | undefined): string =>
  side === undefined ? 'unchanged' : (side?.id ?? 'cleared');

/** A downstream slot as `advanceFromSlot` reads it. */
interface DownstreamSlotRow extends SyncableSlot {
  round: number;
  position: number;
  source_a_type: string;
  source_a_ref: string;
  source_b_ref: string;
}
