import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import {
  BLACK_CARD,
  CARD_SAVED_AT,
  ENDED_BY_THE_CARD,
  RECORD,
  TEAM_BOUT,
  cardOf,
  teamCardBout,
} from './penalties.team-card.fixtures';
import {
  AFTER_THE_CARD,
  BEFORE_THE_CARD,
  BOUT,
  blackCard,
  setup,
  type Seed,
} from './penalties.void-black-card.fixtures';

/**
 * Ruling 1213. A black card's first send saves the card, works the score out from the sheet, then
 * forfeits. Stopped at the score, its resend forfeits a bout that reads without the card's points:
 * so the resend works the score out before its forfeit too. A Fighter's card and a team's.
 */

const SAVED = blackCard({ client_uuid: 'card-uuid', reason: 'x', recorded_at: CARD_SAVED_AT });

/** The Fighter's saved card sent again, its bout running 2 - 1 under a list whose card ends it. */
function fighter(seed: Seed = {}, effect: 'match' | 'none' = 'match') {
  const opened = setup({
    forfeit: null,
    cards: [SAVED],
    cardPath: { first: effect, second: effect },
    ...seed,
  });
  const body = {
    clientUuid: 'card-uuid',
    sequence: 1,
    registrationId: 'reg-blue',
    directCard: 'black',
    reason: 'x',
    occurredAt: '2026-11-25T10:00:00.000Z',
  };
  const send = (over: object = {}) =>
    opened.service.createPenalty('m1', { ...body, ...over } as never, { staffAccountId: 's-1' });
  return { ...opened, send };
}

/** The team's saved card sent again, its bout running 2 - 3. */
function team(seed: Parameters<typeof teamCardBout>[0] = {}) {
  const opened = teamCardBout({ cards: [cardOf()], ...seed });
  return { ...opened, send: (over: object = {}) => opened.send({ ...BLACK_CARD, ...over }) };
}

type Opened = ReturnType<typeof fighter> | ReturnType<typeof team>;
const recomputes = ({ scoring }: Opened) => scoring.recomputeMatchScore.mock.calls;
const forfeitsOf = ({ db }: Opened) =>
  writesTo(db, 'match_forfeits')
    .filter((write) => write.op === 'insert')
    .map((write) => write.row as Record<string, Record<string, unknown>>);

/** The recompute writes `score` on the bout: what every read of it answers from then on. */
function recomputeWrites({ db, scoring }: Opened, row: Record<string, unknown>) {
  scoring.recomputeMatchScore.mockImplementationOnce(async () => {
    const seeded = db.from.getMockImplementation()!;
    const rescored = mockSupabase({ matches: { rows: [row] } });
    const updates = seeded('matches').update;
    db.from.mockImplementation((table: string) => {
      const chain = table === 'matches' ? rescored.from(table) : seeded(table);
      if (table === 'matches') chain.update = updates as never;
      return chain;
    });
    return { redScore: 0, blueScore: 0 };
  });
}

describe('a resent black card works the score out before its forfeit', () => {
  it('a Fighter’s: the forfeit records the bout with the card’s points', async () => {
    const again = fighter();
    const phases = { id: 'phase-1', type: 'pool', tournament_id: 'tournament-1' };
    recomputeWrites(again, {
      ...BOUT,
      ...BEFORE_THE_CARD,
      pool_id: 'pool-1',
      phases,
      blue_score: -1,
    });

    await expect(again.send()).resolves.toMatchObject({ id: 'card-black' });

    expect(recomputes(again)).toEqual([['m1', undefined, 'throw']]);
    expect(forfeitsOf(again).map((row) => row['previous_match_state'])).toEqual([
      expect.objectContaining({ red_score: 2, blue_score: -1 }),
    ]);
  });

  it('a team’s: the same', async () => {
    const again = team();
    recomputeWrites(again, { ...TEAM_BOUT, red_score: 0 });

    await expect(again.send()).resolves.toMatchObject({ id: 'card-new' });

    expect(recomputes(again)).toEqual([['m1', undefined, 'throw']]);
    expect(forfeitsOf(again).map((row) => row['previous_match_state'])).toEqual([
      expect.objectContaining({ red_score: 0, blue_score: 3 }),
    ]);
  });

  it.each([
    ['a Fighter’s', fighter],
    ['a team’s', team],
  ])('%s queued card is scored at its own time', async (_, open) => {
    const again = open();
    const at = new Date(Date.now() - 60_000).toISOString();

    await again.send({ occurredAt: at, sentAt: new Date().toISOString() });

    expect(recomputes(again)).toEqual([['m1', expect.any(String), 'throw']]);
  });

  it('a list whose card ends nothing still gets the card’s points', async () => {
    const again = fighter({}, 'none');

    await again.send();

    expect(recomputes(again)).toHaveLength(1);
    expect(forfeitsOf(again)).toEqual([]);
  });

  it.each([
    ['a Fighter’s', fighter],
    ['a team’s', team],
  ])(
    '%s: a recompute that fails is an error the pad sends again: nothing is forfeited',
    async (_, open) => {
      const again = open();
      again.scoring.recomputeMatchScore.mockRejectedValueOnce(new Error('the read of matches'));

      await expect(again.send()).rejects.toThrow('the read of matches');

      expect(again.db.writes).toEqual([]);
    },
  );
});

describe('a resent black card leaves the score alone', () => {
  const MARK = '2026-11-25T10:05:00.000Z';
  const VOIDED = { status: 'voided' };
  /** The record of a Fighter's card, its bout still in play. */
  const LIVE = {
    reason: 'black_card_1',
    winner_registration_id: 'reg-red',
    forfeiting_score: 0,
    opponent_score: 5,
    resulting_match_state: {},
  };
  const cases: [string, () => Opened][] = [
    ['a Fighter’s bout completed', () => fighter({ bout: AFTER_THE_CARD })],
    ['a Fighter’s bout put back in play since', () => fighter({ bout: { back_in_play_at: MARK } })],
    ['a Fighter’s forfeit taken back since', () => fighter({ forfeit: { voided_at: MARK } })],
    ['a Fighter’s live record', () => fighter({ forfeit: LIVE })],
    [
      'a Fighter’s record a reserve closed',
      () =>
        fighter({ forfeit: { replaced_at: MARK }, bout: { blue_registration_id: 'reg-chloe' } }),
    ],
    ['a Fighter’s bout voided', () => fighter({ bout: VOIDED })],
    ['a Fighter’s Event over', () => fighter({ eventStatus: 'completed' })],
    ['a team’s bout completed', () => team({ bout: ENDED_BY_THE_CARD })],
    ['a team’s live record', () => team({ forfeits: [{ ...RECORD, resulting_match_state: {} }] })],
    ['a team’s bout voided', () => team({ bout: VOIDED })],
  ];
  it.each(cases)('%s', async (_, open) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = open();

    await expect(again.send()).resolves.toMatchObject({ card: 'black' });

    expect(recomputes(again)).toEqual([]);
    vi.restoreAllMocks();
  });
});

/**
 * A yellow or red card costs points too, and its first send may have stopped between the card and
 * the score. Its resend was answered "saved", with the score left as it was.
 */
describe('a resent yellow or red card scores its bout again', () => {
  const red = (over: object = {}, bout: object = {}) => {
    const card = { ...SAVED, card: 'red', causes_match_forfeit: false, ...over };
    const again = fighter({ cards: [card], bout } as Seed);
    const send = (body: object = {}) => again.send({ directCard: 'red', ...body });
    return { ...again, send };
  };

  it('at the time of the card, and answers the saved row', async () => {
    const again = red();
    const at = new Date(Date.now() - 60_000).toISOString();

    await expect(
      again.send({ occurredAt: at, sentAt: new Date().toISOString() }),
    ).resolves.toMatchObject({ card: 'red' });

    expect(again.scoring.recomputeSheetAgain.mock.calls).toEqual([['m1', expect.any(String)]]);
    // Never the correction's question: nobody corrected anything.
    expect(recomputes(again)).toEqual([]);
    expect(forfeitsOf(again)).toEqual([]);
  });

  it('not when the card was voided since', async () => {
    const again = red({ voided: true });

    await again.send();

    expect(again.scoring.recomputeSheetAgain).not.toHaveBeenCalled();
  });
});
