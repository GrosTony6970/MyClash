import { Logger } from '@nestjs/common';
import { BLACK_CARD_REASONS } from '@myclash/rulesets';
import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import { TEAM_REPAIR_RECORD_COLUMNS } from '../matches/forfeit-side';
import type { MatchForfeitsService } from '../matches/match-forfeits.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { teamBlackCardForfeit } from './card-side';
import { teamForfeitRules } from './forfeit-rules-in-force';

/**
 * A team black card loses this Match only (ruling 972): the team forfeits the bout through the
 * forfeit door's team path, under its penalty ruleset's own rules (`teamForfeitRules`, call 1).
 * The card door reads those rules BEFORE it writes the card, so a failed read leaves no card
 * saved with no forfeit; the forfeit runs after the card, as a Fighter's does.
 */

const logger = new Logger('TeamBlackCard');

/**
 * How far before a team black card a take-back still stops the card's resend (ruling 1132): the
 * take-back's time is the app's clock, the card's the database's, and the two can drift apart by a
 * little. A few seconds covers that drift; a take-back a minute before the card is an older moment.
 */
export const TAKE_BACK_SKEW_MS = 5_000;

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;
type Actor = { userId?: string; staffAccountId?: string; canOverrideLocked?: boolean };

export interface TeamCardDeps {
  db: Client;
  forfeits: MatchForfeitsService;
}

/** The bout a team card is on, as the card door read it. */
export interface TeamCardBout {
  id: string;
  status: string | null;
  tournamentId: string;
}

/**
 * The team's forfeit of this Match, under the rules the card door read before the card. A bout
 * already completed forfeits nothing (call 2): the card stays on record with its points.
 */
export async function forfeitForTeamBlackCard(
  deps: TeamCardDeps,
  bout: TeamCardBout,
  card: { teamId: string; note: string; rules: ForfeitRulesInForce },
  actor: Actor,
  causedAt?: string,
): Promise<void> {
  if (bout.status === 'completed') return;
  // No `canContinue`: a team has no status, and the forfeit door refuses it for a team (call 4).
  const { dto, cardEffect } = teamBlackCardForfeit(card.teamId, card.note);
  await deps.forfeits.createForfeit(bout.id, dto, actor, causedAt, {
    rules: card.rules,
    cardEffect,
  });
}

/** The live forfeit a black card of this team made on the bout, or null. */
async function liveTeamCardForfeit(db: Client, matchId: string, teamId: string) {
  const { data, error } = await db
    .from('match_forfeits')
    // What the team repair reads of it: the record goes to `repairTeamForfeit` as read.
    .select(TEAM_REPAIR_RECORD_COLUMNS)
    .eq('match_id', matchId)
    .eq('forfeiting_team_id', teamId)
    .in('reason', BLACK_CARD_REASONS)
    .is('voided_at', null);
  // Read as none, a resend forfeited the bout again over a record a first send left half done.
  if (error) throw new Error(`The forfeit of the team black card was not read: ${error.message}`);
  return ((data ?? []) as unknown as Row[])[0] ?? null;
}

/**
 * Whether any forfeit of the bout was taken back at or after the card was saved (ruling 1132).
 * Asked once no live black-card forfeit of the team stands. Any forfeit counts, of either team and
 * for any reason: a take-back puts the bout back in play, and a resend must not end it again over
 * the organiser's hand (ruling 1111). The time of the take-back places it, not the time the forfeit
 * was written: a forfeit made before the card and voided after it counts too, and a forfeit voided
 * before the card belongs to an earlier moment and does not. Two clocks meet here: `voided_at` is
 * the app's, `recorded_at` the database's. A take-back up to `TAKE_BACK_SKEW_MS` before the card
 * still counts, so an app clock a little behind cannot make a resend forfeit the bout over the
 * organiser's hand. The error then falls the safe way: the card stays on record with no forfeit,
 * and the organiser forfeits by hand if a take-back that close was in fact older than the card.
 */
async function takenBackSinceCard(db: Client, matchId: string, savedAt: string) {
  const since = new Date(Date.parse(savedAt) - TAKE_BACK_SKEW_MS).toISOString();
  const { data, error } = await db
    .from('match_forfeits')
    .select('id')
    .eq('match_id', matchId)
    .not('voided_at', 'is', null)
    .gte('voided_at', since)
    .limit(1);
  // Read as none, a resend forfeited the bout again over an organiser's take-back.
  if (error) throw new Error(`The taken-back forfeits of the team were not read: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * A live team black card sent again. Its first send may have saved the card and stopped before
 * the forfeit was whole; the tablet's resend is the only send left to finish it. A live forfeit of
 * the card goes through the one team repair (a bout still in play completed from the record, a
 * completed bout whose record kept no result stamped, then the bout handed on). With none, a bout
 * not completed is forfeited now, unless a forfeit of the bout (either team, any reason) was taken
 * back at or after the card was saved: that take-back is an organiser's, and a resend never undoes
 * it. So:
 * - the first send stopped before its forfeit: no take-back since the card, the resend forfeits;
 * - its forfeit ran and was taken back: the resend leaves the bout as the organiser left it;
 * - a later black card, after an earlier forfeit was taken back before it: that take-back is older
 *   than the later card, so the later card forfeits on its first send and on its resend;
 * - a forfeit made before the card, then taken back after it (the other team's, a withdrawal, an
 *   earlier card's): the bout is back in play by the organiser's hand, so the resend forfeits
 *   nothing either.
 * Each is safe to repeat. No review and no settle: a team has none.
 */
export async function replayTeamBlackCard(
  deps: TeamCardDeps,
  bout: TeamCardBout,
  card: { teamId: string; note: string; savedAt: string },
  actor: Actor,
  causedAt?: string,
): Promise<void> {
  const record = await liveTeamCardForfeit(deps.db, bout.id, card.teamId);
  if (record) return deps.forfeits.repairTeamForfeit(record);
  if (await takenBackSinceCard(deps.db, bout.id, card.savedAt)) {
    logger.log(
      `A resend of the black card of team ${card.teamId} saved at ${card.savedAt} forfeits nothing: a forfeit of bout ${bout.id} was taken back since`,
    );
    return;
  }
  const rules = await teamForfeitRules(deps.db, bout.tournamentId);
  await forfeitForTeamBlackCard(deps, bout, { ...card, rules }, actor, causedAt);
}
