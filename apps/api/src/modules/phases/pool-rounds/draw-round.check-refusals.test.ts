/**
 * A draw's check refuses as its draw does (`DrawRoundService.checkDraw`; slice S7, ruling 1062): the
 * same status, code, words and ties, each world asked on two databases of its own, and the check
 * sends nothing. Of the four questions the writer asks under its lock (0327), the fixture asks the two
 * a check asks early: the time of the draw and the count of fought bouts.
 */
import { describe, expect, it, vi } from 'vitest';
import type { DrawRoundDto } from './pool-rounds.dto';
import {
  type CheckWorld,
  T,
  drawDb,
  entrantIds,
  expectNothingSent,
  refusalOf,
} from './round-checks.fixtures';

vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

const ASK: DrawRoundDto = { how: 'balanced', keepMetApart: false, keepClubsApart: false };
const DRAWN_AT = '2026-12-19T13:00:00.123456+00:00';
const again = (over: Partial<NonNullable<DrawRoundDto['again']>> = {}): DrawRoundDto => ({
  ...ASK,
  again: { drawnAt: DRAWN_AT, ...over },
});
const POOL_5 = { number: 5, size: 8 };

/** Twelve in round 1, eight go on, round 2 prepared as Pool 5. */
const PREPARED: CheckWorld = {
  entrants: 12,
  cuts: [{ goOn: 8, by: 'overall' }],
  round2: { pools: [POOL_5] },
};
const DRAWN: CheckWorld = { ...PREPARED, round2: { pools: [POOL_5], drawnAt: DRAWN_AT } };
const MISSING: CheckWorld = { ...PREPARED, round2: undefined };
const LEVELS = [{ goOn: 8, by: 'overall', tiers: { lower: 4, back: { way: 'places' } } }];

/** The check's refusal, compared with the draw's. */
async function refusedBoth(w: CheckWorld, dto: DrawRoundDto, userId = 'u-1') {
  const asked = drawDb(w);
  const check = await refusalOf(asked.draw.checkDraw(T, 2, dto, userId));
  expectNothingSent(asked.db);
  expect(check).toEqual(await refusalOf(drawDb(w).draw.drawRound(T, 2, dto, userId)));
  return check.body as { code: string; ties?: unknown; scoredMatches?: number };
}

describe('a check refuses as its draw does', () => {
  const refusals: Array<[string, CheckWorld, DrawRoundDto]> = [
    ['round_not_in_format', { ...MISSING, cuts: [] }, ASK],
    ['round_before_missing', { ...MISSING, noRound1: true }, ASK],
    ['round_not_over', { ...PREPARED, round1Open: true }, ASK],
    ['tie_pick_stale', PREPARED, { ...ASK, tiePicks: [['e-12']] }],
    ['round_already_drawn', DRAWN, ASK],
    ['round_not_drawn', PREPARED, again()],
    ['draw_leaves_no_pool', { ...PREPARED, out: entrantIds(11) }, ASK],
    ['round_tiers_not_prepared', { ...PREPARED, cuts: LEVELS }, ASK],
    ['pool_size_below_two', MISSING, { ...ASK, poolCount: 5 }],
    [
      'later_round_drawn',
      {
        ...DRAWN,
        cuts: [...DRAWN.cuts, { goOn: 4, by: 'overall' }],
        round3: [{ number: 6, size: 4 }],
        round3DrawnAt: DRAWN_AT,
      },
      again(),
    ],
  ];

  it.each(refusals)('%s', async (code, w, dto) => {
    expect((await refusedBoth(w, dto)).code).toBe(code);
  });

  it('the round was drawn again since it was read: round_already_drawn', async () => {
    const earlier = again({ drawnAt: '2026-12-19T12:00:00+00:00' });
    expect((await refusedBoth(DRAWN, earlier)).code).toBe('round_already_drawn');
  });

  it('drawn already: the refusal names the draw, so a new one can be asked from it', async () => {
    expect(await refusedBoth(DRAWN, ASK)).toMatchObject({ drawnAt: DRAWN_AT });
  });

  it('the round was drawn again a microsecond later: round_already_drawn', async () => {
    const before = again({ drawnAt: DRAWN_AT.replace('123456', '123455') });
    expect((await refusedBoth(DRAWN, before)).code).toBe('round_already_drawn');
  });

  it('the same instant written with a Z is the same draw, as the database compares it', async () => {
    const { draw, sent } = drawDb(DRAWN);
    const asZ = again({ drawnAt: '2026-12-19T13:00:00.123456Z' });
    expect((await draw.checkDraw(T, 2, asZ, 'u-1')).drawnAt).toBe(DRAWN_AT);
    await draw.drawRound(T, 2, asZ, 'u-1');
    expect(sent.draws).toHaveLength(1);
  });

  it('a bout of a round prepared and not drawn was fought: the count, as for a draw again', async () => {
    expect(await refusedBoth({ ...PREPARED, fought: { 'p5-b1': 'completed' } }, ASK)).toMatchObject(
      { code: 'scored_bouts_would_be_discarded', scoredMatches: 1 },
    );
  });

  it('a tie at the cut names each tied Fighter and the club in full', async () => {
    const body = await refusedBoth({ ...PREPARED, level: ['e-09'] }, ASK);
    expect(body).toMatchObject({
      code: 'tie_at_cut',
      ties: [
        {
          into: 'upper',
          part: 0,
          places: 1,
          entrantIds: ['e-08', 'e-09'],
          names: ['Entrant 08', 'Entrant 09'],
          clubs: ['Club of e-08', 'Club of e-09'],
        },
      ],
    });
  });

  it('a tie between teams names no club', async () => {
    const body = await refusedBoth({ ...PREPARED, kind: 'team', level: ['e-09'] }, ASK);
    expect(body).toMatchObject({ code: 'tie_at_cut', ties: [{ clubs: [null, null] }] });
  });

  it('the pick answers the tie: the one picked goes on', async () => {
    const { draw } = drawDb({ ...PREPARED, level: ['e-09'] });
    const check = await draw.checkDraw(T, 2, { ...ASK, tiePicks: [['e-09']] }, 'u-1');
    expect(check.upper.map((e) => e.entrantId)).toEqual([...entrantIds(7), 'e-09']);
  });
});

describe('a draw again over bouts started, ended or forfeited', () => {
  const fought: CheckWorld = {
    ...DRAWN,
    // A voided bout keeps its hits and counts for nothing.
    fought: { 'p5-b1': 'completed', 'p5-b2': 'running', 'p5-b3': 'paused', 'p5-b4': 'voided' },
  };

  it.each([
    ['no count sent', again(), 'u-1'],
    ['another count than the real one', again({ discardScoredResults: 2 }), 'u-owner'],
  ])('%s: scored_bouts_would_be_discarded, with the real count', async (_name, dto, userId) => {
    expect(await refusedBoth(fought, dto, userId)).toMatchObject({
      code: 'scored_bouts_would_be_discarded',
      scoredMatches: 3,
      phaseId: 'r2',
    });
  });

  it('the real count, sent by somebody who does not own the club: discard_requires_owner', async () => {
    const body = await refusedBoth(fought, again({ discardScoredResults: 3 }));
    expect(body.code).toBe('discard_requires_owner');
  });

  it('the real count, sent by the owner: checked', async () => {
    const { draw, db } = drawDb(fought);
    const check = await draw.checkDraw(T, 2, again({ discardScoredResults: 3 }), 'u-owner');
    expect(check.drawnAt).toBe(DRAWN_AT);
    expectNothingSent(db);
  });
});
