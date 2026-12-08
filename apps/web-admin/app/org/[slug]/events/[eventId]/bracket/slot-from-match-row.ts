import type { BracketSlotData } from '@myclash/ui';
import { sideKey } from '@myclash/types/side-key';

/** The `matches` columns a realtime change carries that a bracket card shows. */
export interface IncomingMatchRow {
  id: string;
  bracket_slot_id?: string | null;
  red_score?: number | null;
  blue_score?: number | null;
  /** A duel bout's duels won (slice 6). A raw row carries no duel flag: the slot keeps its own. */
  red_round_wins?: number | null;
  blue_round_wins?: number | null;
  status?: string;
  red_registration_id?: string | null;
  blue_registration_id?: string | null;
  winner_registration_id?: string | null;
  /** A team bout's winner (0282): a side is a Registration or a team. */
  winner_team_id?: string | null;
}

/** What the merge writes: the fields of a slot both the page's wire and the card's shape hold. */
type MergedSlot = Pick<
  BracketSlotData,
  | 'matchId'
  | 'redScore'
  | 'blueScore'
  | 'redRoundWins'
  | 'blueRoundWins'
  | 'status'
  | 'winnerSideId'
>;

/**
 * A bracket card after a realtime change to its bout, merged in place.
 *
 * The card crowns the stored winner only (spec 2026-11-27-bout-result-is-stored): a bout that
 * finishes names it here, a reopened one clears it. Left out, a finished bout read winner-less —
 * no crown, an empty podium step — until the next poll; the score fallback used to hide that.
 * The winner is read by its side key (`sideKey`): a Fighter wins into `winner_registration_id`, a
 * team into `winner_team_id`.
 */
export function slotFromMatchRow<S extends MergedSlot>(slot: S, incoming: IncomingMatchRow): S {
  const carriesWinner =
    incoming.winner_registration_id !== undefined || incoming.winner_team_id !== undefined;
  return {
    ...slot,
    matchId: incoming.id,
    redScore: incoming.red_score ?? slot.redScore,
    blueScore: incoming.blue_score ?? slot.blueScore,
    // The duels won move with the scores; `duels` stays the slot's (correction 17, race 6b-8).
    redRoundWins: incoming.red_round_wins ?? slot.redRoundWins,
    blueRoundWins: incoming.blue_round_wins ?? slot.blueRoundWins,
    status: incoming.status ?? slot.status,
    winnerSideId: carriesWinner
      ? sideKey(incoming.winner_registration_id, incoming.winner_team_id)
      : slot.winnerSideId,
  };
}
