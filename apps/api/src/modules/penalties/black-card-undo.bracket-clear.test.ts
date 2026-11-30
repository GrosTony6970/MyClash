import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase, supabaseChain, writesTo } from '../../common/testing/supabase-chain';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { MatchForfeitsService } from '../matches/match-forfeits.service';
import { buildSelfRef } from '../phases/bracket-refs';
import { clearDownstreamOf, findDownstreamMatchIds } from '../phases/bracket-downstream';
import { BLACK_CARD_UNDO_REFUSED } from './black-card-undo';
import { PenaltiesService } from './penalties.service';
import { SCORER, setup } from './penalties.void-black-card.fixtures';

/**
 * The plan's call 10: the black card's undo on a bracket bout clears the sides its forfeit fed
 * (`clearFedSides`, through the forfeit's take-back). `takeBackBlackCardForfeit` words every 400
 * of the take-back as a 409 `black_card_undo_refused`, a verdict that drops the pad's remembered
 * undo with a "refused" notice.
 *
 * Paul's black card forfeited bout m1 of the bracket, whose winner feeds the final's red side. The
 * referee undoes the card. Before, a blip on the clear of that side was a raw 400, so the 409: the
 * pad dropped the undo. Now a blip is a 500, which the pad keeps and asks again; a refusal the
 * data caused is still the 409, in our words.
 */

const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };
const CHECK_FAILED = {
  code: '23514',
  message: 'new row for relation "bracket_slots" violates check constraint',
  details: 'Failing row contains (…).',
  hint: '',
};

/** The bracket: m1 in its first slot, the final fed by its winner. */
function bracketOf(clearAnswers: { code: string; message: string }) {
  const bracket = mockSupabase({
    matches: { rows: [{ id: 'm1', bracket_slot_id: 'slot-1' }] },
    bracket_slots: {
      rows: [
        { id: 'slot-1', phase_id: 'phase-9', round: 1, position: 1 },
        {
          id: 'slot-final',
          phase_id: 'phase-9',
          source_a_ref: `winner of ${buildSelfRef(1, 1, 'single_elim', {})}`,
          source_b_ref: null,
        },
      ],
    },
    phases: { rows: [{ id: 'phase-9', type: 'single_elim', config_json: {} }] },
  });
  // The clear of the final's side is the one write: the database answers it `clearAnswers`.
  const seeded = bracket.from.getMockImplementation()!;
  bracket.from.mockImplementation((table: string) => {
    const chain = seeded(table);
    if (table !== 'bracket_slots') return chain;
    chain.update = vi.fn(() => supabaseChain({ data: null, error: clearAnswers })) as never;
    return chain;
  });
  return bracket;
}

/** The card's door over the seeded bout, its forfeit's take-back clearing the real bracket. */
function undoOver(bracket: ReturnType<typeof bracketOf>) {
  const { db, scoring, status } = setup();
  const bracketAdvance = {
    clearDownstreamOf: (matchId: string) => clearDownstreamOf(bracket.service as never, matchId),
    findDownstreamMatchIds: (matchId: string) =>
      findDownstreamMatchIds(bracket.service as never, matchId),
  };
  const forfeits = new MatchForfeitsService(
    db as never,
    undefined,
    undefined,
    bracketAdvance as never,
    undefined,
    undefined,
    status,
  );
  const penalties = new PenaltiesService(
    db as never,
    scoring as never,
    new FrozenResultsGuard(db as never, {} as never),
    undefined,
    forfeits,
    undefined,
    status,
  );
  const undo = () =>
    penalties.voidPenalty('card-black', { reason: 'wrong fighter' }, { userId: SCORER }).then(
      () => null,
      (error: unknown) => error,
    );
  return { db, undo };
}

describe('the black card’s undo, when the clear of the bracket it fed fails (call 10)', () => {
  it('a blip is a 500: the pad keeps the undo and asks again, and the card stays', async () => {
    quietDatabaseLog();
    const { db, undo } = undoOver(bracketOf(FETCH_FAILED));

    const error = await undo();

    expect(error).toEqual(new OwnWordsError('the write of bracket_slots: no code'));
    expect(error).not.toBeInstanceOf(ConflictException);
    expect(writesTo(db, 'match_penalties')).toEqual([]);
    expect(writesTo(db, 'match_forfeits')).toEqual([]);
  });

  it('a refusal the data caused is still the 409 the pad words, in our sentence', async () => {
    quietDatabaseLog();
    const { db, undo } = undoOver(bracketOf(CHECK_FAILED));

    const error = await undo();

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      code: BLACK_CARD_UNDO_REFUSED,
      message: DATABASE_REFUSED_MESSAGE,
    });
    expect(writesTo(db, 'match_penalties')).toEqual([]);
  });
});
