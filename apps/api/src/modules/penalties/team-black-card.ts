import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import { forfeitOnResend, type BlackCardDeps } from './black-card-resend';
import { teamBlackCardForfeit } from './card-side';
import { teamForfeitRules } from './forfeit-rules-in-force';

/**
 * A team black card loses this Match only (ruling 972): the team forfeits the bout through the
 * forfeit door's team path, under its penalty ruleset's own rules (`teamForfeitRules`, call 1).
 * The card door reads those rules BEFORE it writes the card, so a failed read leaves no card
 * saved with no forfeit; the forfeit runs after the card, as a Fighter's does.
 */

type Actor = { userId?: string; staffAccountId?: string; canOverrideLocked?: boolean };

/** The bout a team card is on, as the card door read it. */
export interface TeamCardBout {
  id: string;
  status: string | null;
  /** When it was last put back in play (`matches.back_in_play_at`): null when never. */
  backInPlayAt: string | null;
  tournamentId: string;
}

/**
 * The team's forfeit of this Match, under the rules the card door read before the card. A bout
 * already completed forfeits nothing (call 2): the card stays on record with its points.
 */
export async function forfeitForTeamBlackCard(
  deps: BlackCardDeps,
  bout: TeamCardBout,
  card: { teamId: string; note: string; rules: ForfeitRulesInForce },
  actor: Actor,
  causedAt?: string,
): Promise<void> {
  if (bout.status === 'completed') return;
  // No `canContinue`: a team has no Fighter status, and the forfeit door refuses it (call 4).
  const { dto, cardEffect } = teamBlackCardForfeit(card.teamId, card.note);
  await deps.forfeits.createForfeit(bout.id, dto, actor, causedAt, {
    rules: card.rules,
    cardEffect,
  });
}

/**
 * A live team black card sent again: its forfeit, as `forfeitOnResend` decides it. No review and no
 * settle: a team's card has neither.
 */
export async function replayTeamBlackCard(
  deps: BlackCardDeps,
  bout: TeamCardBout,
  card: { teamId: string; note: string; savedAt: string },
  actor: Actor,
  causedAt?: string,
): Promise<void> {
  const resent = { side: { kind: 'team' as const, id: card.teamId }, savedAt: card.savedAt };
  const forfeit = async () => {
    const rules = await teamForfeitRules(deps.db, bout.tournamentId);
    await forfeitForTeamBlackCard(deps, bout, { ...card, rules }, actor, causedAt);
  };
  await forfeitOnResend(deps, bout, resent, actor, forfeit, causedAt);
}
