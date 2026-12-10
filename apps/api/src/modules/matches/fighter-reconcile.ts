import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import type { BoutDeps } from './fighter-bouts';
import { causeOf, liveForfeitsOf, rowsOf, type Fighter } from './fighter-cause';
import { swissPhasesOver } from './fighter-swiss';
import type { ForfeitVoidActor } from './forfeit-void';
import {
  boutsUnfoughtBy,
  bringBackRecords,
  takeOutBouts,
  type BroughtBack,
  type OutSide,
  type TakenOut,
} from './out-bouts';

export type { TakenOut } from './out-bouts';

/**
 * A Fighter's Pool and Swiss bouts follow their status (slice B, B2; rulings 57, 78, 105, 109,
 * 110; slice B-Swiss, rulings 123-126).
 *
 * - Out (withdrawn or disqualified, whatever the cause): `takeOut` forfeits each of their
 *   scheduled or paused bouts in every Pool phase of the Tournament, and in every Swiss phase that
 *   is not over (a paired bout not started, 123), except a bout whose forfeit the organiser voided
 *   during the current spell out (`voided_at >= out_since`, the void not the reconcile's own): she
 *   put it back, and it stays back until the Fighter's next spell.
 * - In: `bringBack` voids the records written because the Fighter was out — every live forfeit
 *   the reconcile wrote, every one a person recorded under a withdrawal that is voided since
 *   (ruling 105), and every one recorded under the out status (rulings 118, 120) — and puts their
 *   bouts back unless they are in play or were fought again. Not a record on a bout of a Swiss
 *   phase that is over (126): the phase is left alone.
 *
 * Both are safe to run again, which is how a door cut short is repaired: its retry settles, and
 * the reconcile after the settle finds what is left to do. A Pool or Swiss bout feeds no bracket
 * slot, so putting one back un-advances nothing (a bracket already filled stays, §6).
 *
 * The bout half (which bouts, the forfeit, the put-back) is `out-bouts.ts`, one owner for a
 * Fighter and a team; what is the Fighter's own is here: why they are out, and which records
 * come back.
 */

type Client = BoutDeps['db'];
type Row = Record<string, unknown>;

/** The Fighter as the side their status forfeits the bouts of. */
const sideOf = (fighter: Fighter): OutSide => ({
  kind: 'registration',
  id: fighter.id,
  tournamentId: fighter.tournamentId,
  outSince: fighter.outSince,
});

// ── Out ─────────────────────────────────────────────────────────────────────────

/**
 * A Fighter's unfought bouts (`boutsUnfoughtBy`): their scheduled or paused bouts in the
 * Tournament's Pool phases and its Swiss phases that are not over. The follow of a rules change
 * (`follow-rules-change.ts`) asks it of Fighters still in, so it reads nothing of a spell out.
 */
export const unfoughtBoutsOf = (
  db: Client,
  tournamentId: string,
  registrationId: string,
): Promise<Row[]> =>
  boutsUnfoughtBy(db, { kind: 'registration', id: registrationId, tournamentId, outSince: null });

/** Forfeit the Fighter's bouts while they are out; one bout per unit it completed bouts in. */
export function takeOut(
  deps: BoutDeps,
  fighter: Fighter,
  rules: ForfeitRulesInForce,
  actor: ForfeitVoidActor,
): Promise<TakenOut> {
  return takeOutBouts(
    deps,
    sideOf(fighter),
    async () => causeOf(deps.db, fighter, rules, await liveForfeitsOf(deps.db, fighter)),
    rules,
    actor,
  );
}

// ── In ──────────────────────────────────────────────────────────────────────────

/**
 * Void what was written because the Fighter was out, and put each bout back: every live record
 * the reconcile wrote, every one a person recorded under a withdrawal voided since (ruling 105),
 * and every one recorded under the out status (rulings 118, 120: the Fighter is in, so the hand,
 * the card or the review that held them out is gone). Not a record that disqualified on its own
 * (a conduct forfeit recorded under a withdrawal, ruling 112): it stores an outcome, and while it
 * is live the Fighter is not in.
 */
export async function bringBack(
  deps: BoutDeps,
  fighter: Fighter,
  actor: ForfeitVoidActor,
): Promise<BroughtBack> {
  const forfeits = await liveForfeitsOf(deps.db, fighter);
  const auto = forfeits.filter((f) => f['auto_created'] === true);
  const byHand = forfeits.filter((f) => !f['auto_created'] && f['fighter_outcome'] == null);
  const underRoot = byHand.filter((f) => f['parent_forfeit_id'] != null);
  const voidedRoots = await voidedAmong(
    deps.db,
    underRoot.map((f) => f['parent_forfeit_id'] as string),
  );
  const records = await outsideOverPhases(deps.db, [
    ...auto,
    ...underRoot.filter((f) => voidedRoots.has(f['parent_forfeit_id'] as string)),
    ...byHand.filter((f) => f['under_out_status'] === true && f['parent_forfeit_id'] == null),
  ]);
  return bringBackRecords(deps, records, actor);
}

/**
 * The records but those on a bout of a Swiss phase that is over (126): `takeOut`'s own forfeit can
 * be what closed the phase, and the phase is left alone, its standings as played. Those stay live,
 * counting for nothing (the settle counts no record the reconcile wrote, nor one under a root or
 * under the out status, and none of them carries a `fighter_outcome`: 0242).
 */
async function outsideOverPhases(db: Client, records: Row[]): Promise<Row[]> {
  if (records.length === 0) return records;
  const bouts = rowsOf(
    'The bouts of the records to bring back',
    await db
      .from('matches')
      .select('id, phase_id')
      .in('id', [...new Set(records.map((f) => f['match_id'] as string))]),
  );
  const phaseOf = new Map(bouts.map((bout) => [bout['id'] as string, bout['phase_id'] as string]));
  const swiss = rowsOf(
    'The Swiss phases of those bouts',
    await db
      .from('phases')
      .select('id')
      .in('id', [...new Set(phaseOf.values())])
      .eq('type', 'swiss'),
  );
  if (swiss.length === 0) return records;
  const over = await swissPhasesOver(
    db,
    swiss.map((phase) => phase['id'] as string),
  );
  return records.filter((f) => !over.has(phaseOf.get(f['match_id'] as string) ?? ''));
}

/** Which of these records are voided. */
async function voidedAmong(db: Client, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = rowsOf(
    'The withdrawals the records hang off',
    await db
      .from('match_forfeits')
      .select('id')
      .in('id', [...new Set(ids)])
      .not('voided_at', 'is', null),
  );
  return new Set(rows.map((row) => row['id'] as string));
}
