import { restampAfterInsert, type MatchRulesetStamp } from '../phases/match-ruleset';
import { forfeitOutcomeOf } from '@myclash/rulesets';
import { sideKey } from '@myclash/types/side-key';
import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import {
  completeMatch,
  insertForfeit,
  liveMatchIds,
  matchSnapshot,
  readSheetAgain,
  reopenClockTakenBack,
  resolveScores,
  restoreMatchState,
  rulesetsOfBoutsPutBack,
  stampResultingState,
  UNIQUE_VIOLATION,
  winnerOf,
  type BoutDeps,
} from './fighter-bouts';
import { rowsOf, type Cause } from './fighter-cause';
import { swissPhasesOver } from './fighter-swiss';
import { forfeitEndReason } from './forfeit-end-reason';
import { completeFromRecord, forfeitSideColumns, isTeamRecord } from './forfeit-side';
import { isReplaced } from './forfeit-replaced';
import { recordedResultDiverged } from './recorded-result';
import { stampForfeitVoided, type ForfeitVoidActor } from './forfeit-void';
import type { SideColumns } from './winner-columns';

/**
 * The bout half of "out" (Call 81): what a side's status does to its Pool (and, for a Fighter,
 * Swiss) bouts. One owner for a Fighter and a team: the side is named by its kind and its key
 * (`OutSide`), and only the parts that differ by kind are chosen here: the phases read, the bouts
 * read, the column of the put-back skip, and the side part of the forfeit record. Out is
 * `takeOutBouts`, in is `bringBackRecords`; what each does, and why, is told once in
 * `fighter-reconcile.ts`. Which records come back, and why a side is out, are the caller's.
 */

type Client = BoutDeps['db'];
type Row = Record<string, unknown>;

/** A side whose status forfeits its bouts: a Fighter (a Registration) or a team. */
export interface OutSide {
  kind: 'registration' | 'team';
  id: string;
  tournamentId: string;
  /**
   * Set exactly while the side is out: tied to the status by a CHECK (0240 for a Registration,
   * 0308 for a team). Null for a side still in.
   */
  outSince: string | null;
}

/**
 * What one `takeOutBouts` did: the bouts it forfeited, and one of them per unit the completion
 * owner closes: a Pool phase, or a Swiss round (a Fighter can hold unstarted bouts in two rounds).
 * `ended`: every one of them, for the pistes they were on.
 */
export interface TakenOut {
  forfeited: number;
  ended: string[];
  boutPerUnit: Map<string, string>;
}

/** The unit a bout is handed to the completion owner by: its Swiss round, else its phase. */
const unitOf = (bout: Row): string =>
  (bout['swiss_round_id'] as string | null) ?? (bout['phase_id'] as string);

// ── Out ─────────────────────────────────────────────────────────────────────────

/**
 * The Pool phases of the Tournament, and its Swiss phases that are not over (125). A team reads
 * its Pool phases alone: a team Tournament holds no Swiss phase (0289, 0290).
 */
async function phasesToTakeOutOf(db: Client, side: OutSide): Promise<string[]> {
  const phases = rowsOf(
    'The Pool and Swiss phases',
    await db
      .from('phases')
      .select('id, type')
      .eq('tournament_id', side.tournamentId)
      .in('type', side.kind === 'team' ? ['pool'] : ['pool', 'swiss']),
  );
  const swiss = phases.filter((phase) => phase['type'] === 'swiss').map((p) => p['id'] as string);
  const over = await swissPhasesOver(db, swiss);
  return phases.map((phase) => phase['id'] as string).filter((id) => !over.has(id));
}

/** A Fighter's bout, read by Registration: a bout with a Registration holds no team (0282). */
const FIGHTER_UNFOUGHT_SELECT =
  'id, phase_id, swiss_round_id, red_registration_id, blue_registration_id, red_score, blue_score, status, winner_registration_id, ended_at, end_reason';

/** A team's bout: both kinds of each side and of the winner, so `winnerColumns` reads them all. */
const TEAM_UNFOUGHT_SELECT =
  'id, phase_id, swiss_round_id, red_registration_id, red_team_id, blue_registration_id, blue_team_id, red_score, blue_score, status, winner_registration_id, winner_team_id, ended_at, end_reason';

/**
 * A side's unfought bouts in the phases `phasesToTakeOutOf` names. A Fighter's are their scheduled
 * or paused bouts. A team's are its scheduled bouts only (Race 5): a team is refused while a
 * Match of it is in play (ruling 1344), so a paused team bout exists only when a Start won the
 * race, and no follow forfeits a Match the referee merely halted. The ONE owner of "which
 * bouts": the put-back skip reads them, and so does the follow of a rules change
 * (`follow-rules-change.ts`), which asks it of Fighters still in, so it reads nothing of a spell.
 */
export async function boutsUnfoughtBy(db: Client, side: OutSide): Promise<Row[]> {
  const phases = await phasesToTakeOutOf(db, side);
  if (phases.length === 0) return [];
  if (side.kind === 'team') {
    return rowsOf(
      'The Pool bouts of the team',
      await db
        .from('matches')
        .select(TEAM_UNFOUGHT_SELECT)
        .in('phase_id', phases)
        .eq('status', 'scheduled')
        .or(`red_team_id.eq.${side.id},blue_team_id.eq.${side.id}`),
    );
  }
  return rowsOf(
    'The Pool and Swiss bouts of the Fighter',
    await db
      .from('matches')
      .select(FIGHTER_UNFOUGHT_SELECT)
      .in('phase_id', phases)
      .in('status', ['scheduled', 'paused'])
      .or(`red_registration_id.eq.${side.id},blue_registration_id.eq.${side.id}`),
  );
}

/** The bouts the side's status forfeited that an organiser put back by hand in this spell out. */
async function boutsPutBackByHand(db: Client, side: OutSide): Promise<Set<string>> {
  const putBack = rowsOf(
    'The bouts put back by hand',
    await db
      .from('match_forfeits')
      .select('match_id')
      .eq('tournament_id', side.tournamentId)
      .eq(side.kind === 'team' ? 'forfeiting_team_id' : 'forfeiting_registration_id', side.id)
      .eq('auto_created', true)
      .eq('voided_by_return', false)
      // Never null while the side is out: a CHECK ties it to the status (0240, 0308).
      .gte('voided_at', side.outSince as string),
  );
  return new Set(putBack.map((row) => row['match_id'] as string));
}

/** The side's unfought bouts, but the ones put back by hand in this spell out. */
async function boutsToTakeOut(db: Client, side: OutSide): Promise<Row[]> {
  const bouts = await boutsUnfoughtBy(db, side);
  if (bouts.length === 0) return [];
  const handled = await boutsPutBackByHand(db, side);
  return bouts.filter((bout) => !handled.has(bout['id'] as string));
}

/**
 * The bouts `takeOutBouts` will forfeit for a side that is out, once `putBack` (bouts it fights, over
 * now) are unfought again: the same two reads, asked before the write.
 */
export async function boutsForfeitedOnceBack(
  db: Client,
  side: OutSide,
  putBack: readonly string[],
): Promise<string[]> {
  const unfought = (await boutsUnfoughtBy(db, side)).map((bout) => bout['id'] as string);
  const handled = await boutsPutBackByHand(db, side);
  return [...new Set([...unfought, ...putBack])].filter((id) => !handled.has(id));
}

/**
 * Forfeit the side's bouts while it is out; one bout per unit it completed bouts in. Why the side
 * is out (`causeOf`) is read only once a bout is left to forfeit, after the bouts and the skip.
 */
export async function takeOutBouts(
  deps: BoutDeps,
  side: OutSide,
  causeOf: () => Promise<Cause>,
  rules: ForfeitRulesInForce,
  actor: ForfeitVoidActor,
): Promise<TakenOut> {
  const taken: TakenOut = { forfeited: 0, ended: [], boutPerUnit: new Map() };
  const bouts = await boutsToTakeOut(deps.db, side);
  if (bouts.length === 0) return taken;
  const cause = await causeOf();
  for (const bout of bouts) {
    if (!(await forfeitOutBout(deps, side, bout, cause, rules, actor))) continue;
    taken.forfeited += 1;
    taken.ended.push(bout['id'] as string);
    if (!taken.boutPerUnit.has(unitOf(bout)))
      taken.boutPerUnit.set(unitOf(bout), bout['id'] as string);
  }
  return taken;
}

/**
 * The side columns of one of the side's bouts, for `completeMatch`. For a Fighter the cast hides
 * two missing columns ON PURPOSE: `FIGHTER_UNFOUGHT_SELECT` names no `red_team_id` /
 * `blue_team_id`, because it reads the bouts by Registration, and a bout that holds a Registration
 * holds no team (0282). So `winnerColumns` answers `winner_team_id: undefined`, which the update
 * leaves out, and the column stays null. Do not "fix" it with `?? null`: an individual bout's
 * `winner_team_id` is null already. A team's read names all four.
 */
const boutSides = (bout: Row): SideColumns => bout as SideColumns;

/**
 * The forfeiting and winning side of the record, per kind. A Fighter's are its two Registration
 * columns, exactly as before teams: its Registration id is its side key, and the winner's, and the
 * row names no team column. A team's are both kinds of each (`forfeitSideColumns`, 0282).
 */
const outSideColumns = (side: OutSide, bout: Row, winnerSideId: string | null) =>
  side.kind === 'team'
    ? forfeitSideColumns(bout, side, winnerSideId)
    : { forfeiting_registration_id: side.id, winner_registration_id: winnerSideId };

/** One bout forfeited by the side's cause. False when another record already holds it. */
async function forfeitOutBout(
  deps: BoutDeps,
  side: OutSide,
  bout: Row,
  cause: Cause,
  rules: ForfeitRulesInForce,
  actor: ForfeitVoidActor,
): Promise<boolean> {
  // 'pool' for a Swiss bout too: the forfeit rules read a Pool and a Swiss bout alike
  // (`isPoolOrSwissPhase`; ruling 72, a Swiss bout can be a forfeit draw).
  const policy = forfeitOutcomeOf(rules, cause.reason, 'pool');
  // The side's bouts, read by the column of its kind (`boutsUnfoughtBy`): its id is its side key.
  const forfeitingSideId = side.id;
  const winnerSideId = winnerOf(bout, forfeitingSideId, policy);
  const scores = resolveScores(bout, forfeitingSideId, policy);
  const { data, error } = await insertForfeit(deps.db, {
    match_id: bout['id'],
    tournament_id: side.tournamentId,
    ...outSideColumns(side, bout, winnerSideId),
    reason: cause.reason,
    score_policy: policy.scorePolicy,
    forfeiting_score: scores.forfeitingScore,
    opponent_score: scores.opponentScore,
    can_continue: false,
    auto_created: true,
    parent_forfeit_id: cause.parentForfeitId,
    previous_match_state: matchSnapshot(bout),
    by_user_id: actor.userId ?? null,
    staff_account_id: actor.staffAccountId ?? null,
  });
  if (error?.code === UNIQUE_VIOLATION) return finishHeldBout(deps, side, bout);
  if (error || !data) {
    throw new Error(`Bout ${String(bout['id'])} was not forfeited: ${error?.message ?? 'no row'}`);
  }
  const endReason = forfeitEndReason(cause.reason);
  await completeMatch(deps, bout['id'] as string, {
    winnerSideId,
    sides: boutSides(bout),
    scores,
    endReason,
  });
  await stampResultingState(deps.db, data['id'] as string, bout['id'] as string);
  return true;
}

/** Whether a record's forfeiting side is this side: its key, and of its kind. */
const forfeitedBy = (record: Row, side: OutSide): boolean =>
  isTeamRecord(record) === (side.kind === 'team') &&
  sideKey(
    record['forfeiting_registration_id'] as string | null,
    record['forfeiting_team_id'] as string | null,
  ) === side.id;

/**
 * The bout already holds a live record. When it is this side's, written by a follow cut short
 * before it completed the bout, the bout is completed by it now; anyone else's is left.
 */
async function finishHeldBout(deps: BoutDeps, side: OutSide, bout: Row): Promise<boolean> {
  const held = rowsOf(
    'The live forfeit of the bout',
    await deps.db
      .from('match_forfeits')
      .select('*')
      .eq('match_id', bout['id'] as string)
      .is('voided_at', null)
      .is('replaced_at', null),
  )[0];
  if (!held || !forfeitedBy(held, side) || !held['auto_created']) {
    return false;
  }
  await completeFromRecord(deps, bout, held);
  await stampResultingState(deps.db, held['id'] as string, bout['id'] as string);
  return true;
}

// ── In ──────────────────────────────────────────────────────────────────────────

/** What one `bringBackRecords` did: the records it voided, and the bouts it put back. */
export interface BroughtBack {
  voided: number;
  putBack: string[];
}

/**
 * Void the records the caller chose (written because the side was out) and put each bout back.
 * The reads of all the bouts (their rulesets, which are in play) run before the first write; each
 * bout's divergence check runs before that bout's own writes, so a failed one can follow writes
 * on earlier bouts.
 */
export async function bringBackRecords(
  deps: BoutDeps,
  records: Row[],
  actor: ForfeitVoidActor,
): Promise<BroughtBack> {
  const back: BroughtBack = { voided: records.length, putBack: [] };
  if (records.length === 0) return back;

  // The reads of all the bouts, before the first write.
  const rulesets = await rulesetsOfBoutsPutBack(
    deps.db,
    records.filter((f) => !isReplaced(f)),
  );
  const live = await liveMatchIds(
    deps.db,
    records.map((f) => f['match_id'] as string),
  );
  for (const record of records) {
    if (await putBackOutRecord(deps, record, rulesets, live, actor))
      back.putBack.push(record['match_id'] as string);
  }
  // The bouts put back read their copy before their write (R3).
  if (rulesets.size > 0) {
    await restampAfterInsert(deps.db, { matchId: records[0]!['match_id'] as string }, deps.logger);
  }
  return back;
}

/**
 * Whether a record's bout goes back when the record is voided. Three reasons to leave the bout alone:
 * a reserve has the side's place on it (ruling 1215), it is in play ('running' or 'paused', `live`), or
 * it was fought again to a result of its own (the divergence check). Reads only.
 */
async function goesBack(db: Client, record: Row, live: ReadonlySet<string>): Promise<boolean> {
  const matchId = record['match_id'] as string;
  const diverged = await recordedResultDiverged(db, matchId, record);
  return !isReplaced(record) && !live.has(matchId) && diverged !== true;
}

/** The bouts `bringBackRecords` will put back for these records: its own decision, with no write. */
export async function boutsPutBackBy(db: Client, records: readonly Row[]): Promise<string[]> {
  const matchIds = records.map((record) => record['match_id'] as string);
  const live = await liveMatchIds(db, matchIds);
  const putBack: string[] = [];
  for (const [at, record] of records.entries()) {
    if (await goesBack(db, record, live)) putBack.push(matchIds[at]!);
  }
  return putBack;
}

/**
 * One record voided, and its bout put back when it goes back (`goesBack`); the record voids either way.
 * A bout put back has its clock reopened and its sheet read again (ruling 330). True when the bout was
 * put back.
 */
async function putBackOutRecord(
  deps: BoutDeps,
  record: Row,
  rulesets: ReadonlyMap<string, MatchRulesetStamp>,
  live: Set<string>,
  actor: ForfeitVoidActor,
): Promise<boolean> {
  const matchId = record['match_id'] as string;
  const previous = (record['previous_match_state'] as Row | null) ?? {};
  const restored = await goesBack(deps.db, record, live);
  if (restored) await restoreMatchState(deps.db, matchId, previous, rulesets);
  await stampForfeitVoided(deps.db, record['id'] as string, actor, true);
  if (!restored) return false;
  await reopenClockTakenBack(deps, matchId, previous);
  await readSheetAgain(deps, matchId, previous);
  return true;
}
