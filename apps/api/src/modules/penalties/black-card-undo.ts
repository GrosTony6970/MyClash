import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { BLACK_CARD_REASONS } from '@myclash/rulesets';
import { hasLeftItsBout, isReplaced, SIDES_OF_ITS_BOUT } from '../matches/forfeit-replaced';
import type { FrozenResultsGuard } from '../matches/frozen-results.guard';
import type { MatchForfeitsService } from '../matches/match-forfeits.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { cardSideColumn, savedCardSide } from './card-side';
import {
  dropReviewAsRead,
  liveBlackCardIds,
  readReview,
  reviewAfterVoid,
  sameReview,
  writeReviewOver,
} from './second-black-card-review';

/**
 * Taking a black card back takes back what the card did (ruling 319).
 *
 * A black card ends its bout as a forfeit, and can put its Fighter out of the
 * Tournament. A void that removed the card alone leaves both standing: the
 * recompute does not touch a bout a live forfeit record holds (ruling 322).
 *
 * So the void of the card goes to `MatchForfeitsService.voidForfeit` first,
 * the one remedy that restores the bout and the bracket. The Fighter's status
 * is settled again once the card is voided (`PenaltiesService.voidPenalty`),
 * and their Pool bouts follow it. Whole or not at all: where that remedy
 * cannot run, the card stays, with ONE coded refusal the pad words.
 *
 * Not the rule of the Reopen button, which still refuses such a bout: a
 * referee who reopens to fix an entry has not asked for the card back.
 */

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;
type Actor = { userId?: string; staffAccountId?: string; canOverrideLocked?: boolean };
type Deps = {
  db: Client;
  forfeits: MatchForfeitsService;
  /** Optional as in `PenaltiesService`, for the same direct-construction tests. */
  frozenResults?: Pick<FrozenResultsGuard, 'isEventOver'>;
};

export const BLACK_CARD_UNDO_REFUSED = 'black_card_undo_refused';

const logger = new Logger('BlackCardUndo');

const refused = (message: string, cause?: unknown) =>
  new ConflictException({ message, code: BLACK_CARD_UNDO_REFUSED }, { cause });

/** A read that failed decides nothing: a plain Error, never "no row". */
function rowsOf(what: string, result: { data: unknown; error: { message: string } | null }): Row[] {
  if (result.error) throw new Error(`${what} could not be read: ${result.error.message}`);
  return (result.data ?? []) as Row[];
}

/** That side's other live black cards on this bout: a Fighter's, or a team's (ADR-022). */
async function otherLiveBlackCardsOnBout(db: Client, card: Row) {
  const side = savedCardSide(card);
  const cards = await db
    .from('match_penalties')
    .select('id')
    .eq('match_id', card['match_id'] as string)
    .eq(cardSideColumn(side), side.id)
    .eq('card', 'black')
    .eq('voided', false)
    .neq('id', card['id'] as string);
  return rowsOf('The black cards', cards).length;
}

/**
 * The forfeit this black card made on its bout, or null: the live one before one a reserve closed
 * (ruling 1215), as both stand when the Fighter came back on the bout and got a black card.
 *
 * Null too while ANOTHER live black card of that side is on the bout: a
 * black card given on an ended bout is saved and its own forfeit refused, so
 * the record there is still earned by the first. A team's card made a record
 * that names the team (ruling 972).
 */
async function blackCardForfeit(db: Client, card: Row): Promise<Row | null> {
  if (card['card'] !== 'black') return null;
  if ((await otherLiveBlackCardsOnBout(db, card)) > 0) return null;
  const side = savedCardSide(card);
  const forfeits = await db
    .from('match_forfeits')
    .select(`id, replaced_at, forfeiting_registration_id, forfeiting_team_id, ${SIDES_OF_ITS_BOUT}`)
    .eq('match_id', card['match_id'] as string)
    .eq(side.kind === 'team' ? 'forfeiting_team_id' : 'forfeiting_registration_id', side.id)
    .in('reason', BLACK_CARD_REASONS)
    .is('voided_at', null);
  const records = rowsOf('The forfeit of the black card', forfeits);
  return records.find((record) => !isReplaced(record)) ?? records[0] ?? null;
}

/**
 * The two things `voidForfeit` does not look at. An Event that is over
 * (ruling 337): the void hands the bout back as the forfeit found it, running
 * or paused, with the Pool bouts forfeited beside it, and there the clock and
 * the pad are refused for everybody, so nobody could end them again. A fact
 * of the Event, with no super admin bypass: a super admin is the one caller
 * who gets this far. A reserve in the Fighter's place is not undone by it (it
 * never writes `bracket_slots`): the organiser voids the closed record first,
 * which brings back no bout, and the card then has no forfeit to take back. So is one whose close
 * failed (`hasLeftItsBout`).
 *
 * A later forfeit of the Fighter and a confirmed review no longer refuse
 * (rulings 106, 107): they were refused only because the void wrote back the
 * status the forfeit FOUND. The status settle now works it out from what stays
 * live, so a later withdrawal keeps the Fighter out, and a review stands while
 * two of the cards it answered are live (`reviewAfterVoid`).
 */
async function assertUndoable(deps: Deps, forfeit: Row, card: Row): Promise<void> {
  if (await deps.frozenResults?.isEventOver(card['match_id'] as string)) {
    throw refused('The Event is over: nobody could end the bouts this black card closed');
  }
  if (isReplaced(forfeit) || hasLeftItsBout(forfeit)) {
    throw refused('A reserve took the place of the fighter this black card put out');
  }
}

/**
 * Asked by the card's void BEFORE its own write. Every refusal of
 * `voidForfeit` comes before its first write too, so a refused undo leaves
 * the forfeit and the card as they were.
 */
export async function takeBackBlackCardForfeit(deps: Deps, card: Row, actor: Actor): Promise<void> {
  const forfeit = await blackCardForfeit(deps.db, card);
  if (!forfeit) return;
  await assertUndoable(deps, forfeit, card);
  try {
    // The card's door settles once the card itself is voided: a settle here would read it live.
    await deps.forfeits.voidForfeit(forfeit['id'] as string, actor, { settledByCaller: true });
  } catch (err) {
    // Its 400s: a bout this one feeds was fought, the bout was fought again.
    // An over Event and a lock are refused before this is asked: by the card's
    // own door for who may not correct there, by `assertUndoable` for who may.
    if (!(err instanceof BadRequestException)) throw err;
    throw refused(err.message, err);
  }
}

/**
 * The review "a second black card" asked for follows the cards left once a black card is
 * voided (`reviewAfterVoid`): a reopened review gets its answer back once every live card is one
 * the answer covered; a confirmed one asks again, or is dismissed, once fewer than two of the cards
 * it answered are live; a review nobody answered goes once fewer than two live cards remain;
 * otherwise the count follows. Written over the review as it was read, once more if it moved.
 * A team's card opened no review: a team has no status (ruling 972).
 */
export async function dropSpentBlackCardReview(db: Client, card: Row): Promise<void> {
  if (card['card'] !== 'black' || savedCardSide(card).kind === 'team') return;
  const tournamentId = card['tournament_id'] as string;
  const registrationId = card['registration_id'] as string;
  // Never throws: the card is voided by now, and the answer must say so.
  try {
    for (const lastTry of [false, true]) {
      // The voided card by its id too: this runs right after its own write.
      const live = (await liveBlackCardIds(db, tournamentId, registrationId)).filter(
        (id) => id !== card['id'],
      );
      const review = await readReview(db, tournamentId, registrationId);
      if (!review) return;
      const next = reviewAfterVoid(review, live);
      if (next !== 'drop' && sameReview(review, next)) return;
      const written =
        next === 'drop'
          ? await dropReviewAsRead(db, review)
          : await writeReviewOver(db, review, next);
      if (written) return;
      if (lastTry) throw new Error('the review changed twice while it was written');
    }
  } catch (err) {
    logger.warn(
      `The second black card review of registration ${String(card['registration_id'])} was not brought up to date`,
      err,
    );
  }
}
