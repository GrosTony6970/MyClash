import { describe, expect, it, vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES, type ForfeitRules } from '@myclash/types/forfeit-rules';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import {
  mockSupabase,
  supabaseChain,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Ruling 1162: the forfeit door's reads dropped their error, so a blip read as "no such bout",
 * "no record", "none fought" or "no forfeit yet". Each read before the first write now answers
 * through `databaseFailed`: a blip is a 500 the pad keeps and sends again, and nothing is
 * written. The reads after the record is written (the reserve of a round-1 bracket bout) cannot
 * stop the door: a blip there is reported, and the bout is forfeited with no reserve.
 */

const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };
const BLIP = (what: string) => new OwnWordsError(`${what}: no code`);

/** Paul (red) against Marc (blue), on a bout of `phaseType`. */
const bout = (phaseType: string, status: string) => ({
  id: 'match-1',
  phase_id: 'phase-1',
  pool_id: phaseType === 'pool' ? 'pool-1' : null,
  bracket_slot_id: phaseType === 'pool' ? null : 'slot-1',
  red_registration_id: 'reg-paul',
  blue_registration_id: 'reg-marc',
  red_score: 0,
  blue_score: 0,
  status,
  phases: { id: 'phase-1', type: phaseType, tournament_id: 'tournament-1', config_json: {} },
});

const rulesTables = (over: Partial<ForfeitRules> = {}): Record<string, TableSeed> => ({
  tournaments: {
    rows: [{ id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' }],
  },
  penalty_rulesets: {
    rows: [
      {
        id: 'pr-1',
        first_black_card_forfeit: 'match',
        second_black_card_forfeit: 'tournament',
        forfeit_rules: { ...CLUB_START_FORFEIT_RULES, ...over },
      },
    ],
  },
});

/**
 * The reads of `table` whose select is `select` (a count when `counted`) answer a blip; every
 * other read answers its seed.
 */
function blipOn(
  db: ReturnType<typeof mockSupabase>,
  table: string,
  select: string,
  counted = false,
) {
  const seeded = db.from.getMockImplementation()!;
  db.from.mockImplementation((name: string) => {
    const chain = seeded(name);
    if (name !== table) return chain;
    const read = chain.select;
    chain.select = vi.fn((columns?: string, options?: { head?: boolean }) =>
      columns === select && Boolean(options?.head) === counted
        ? supabaseChain({ data: null, error: FETCH_FAILED })
        : (read as (...a: unknown[]) => unknown)(columns, options),
    ) as never;
    return chain;
  });
}

const serviceOver = (db: unknown) =>
  new MatchForfeitsService(
    db as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    fighterStatusDouble(),
  );

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

const PAUL_WITHDRAWS = {
  forfeitingRegistrationId: 'reg-paul',
  reason: 'injury',
  canContinue: false,
} as const;

describe('POST /matches/:id/forfeit: a blip on a read before the first write (1162)', () => {
  const poolDoor = (over: Partial<ForfeitRules> = {}) =>
    mockSupabase({
      matches: { rows: [bout('pool', 'running')] },
      match_forfeits: { rows: [], returning: { id: 'forfeit-1' } },
      registrations: { rows: [{ id: 'reg-paul', status: 'checked_in' }] },
      ...rulesTables(over),
    });

  it.each([
    [
      'the bout',
      'matches',
      '*, phases(id, type, tournament_id, config_json)',
      'the read of matches',
    ],
    ['the live record', 'match_forfeits', '*', 'the read of match_forfeits'],
  ])('a blip on %s is a 500, and nothing is written', async (_what, table, select, words) => {
    quietDatabaseLog();
    const db = poolDoor();
    blipOn(db, table, select);

    const error = await failureOf(serviceOver(db).createForfeit('match-1', PAUL_WITHDRAWS));

    expect(error).toEqual(BLIP(words));
    expect(db.writes).toEqual([]);
  });

  it('a blip on "has he fought yet" is a 500, never a disqualification', async () => {
    quietDatabaseLog();
    const db = poolDoor({ disqualifyBeforeFirstBout: true });
    blipOn(db, 'matches', 'id', true);

    const error = await failureOf(serviceOver(db).createForfeit('match-1', PAUL_WITHDRAWS));

    expect(error).toEqual(BLIP('the read of matches'));
    expect(db.writes).toEqual([]);
  });

  it('a blip on the count of his forfeits is a 500, never a count from zero', async () => {
    quietDatabaseLog();
    const db = poolDoor({ disqualifyAfter: 2 });
    blipOn(db, 'match_forfeits', 'id', true);

    const error = await failureOf(serviceOver(db).createForfeit('match-1', PAUL_WITHDRAWS));

    expect(error).toEqual(BLIP('the read of match_forfeits'));
    expect(db.writes).toEqual([]);
  });
});

const SIDES = { red_registration_id: 'reg-red', blue_registration_id: 'reg-blue' };
const LOCK_AND_SIDES =
  'locked_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id';

describe('the take-back: a blip on a read before the first write (1162)', () => {
  const record = {
    id: 'forfeit-1',
    match_id: 'match-1',
    forfeiting_registration_id: 'reg-red',
    winner_registration_id: 'reg-blue',
    reason: 'injury',
    parent_forfeit_id: null,
    voided_at: null,
    previous_match_state: { status: 'running', red_score: 0, blue_score: 0 },
  };
  const takeBack = () => {
    const db = mockSupabase({
      match_forfeits: { rows: [record] },
      matches: {
        rows: [
          {
            id: 'match-1',
            status: 'completed',
            locked_at: null,
            ...SIDES,
            winner_registration_id: 'reg-blue',
            end_reason: 'forfeit',
          },
          { id: 'sf-1', status: 'scheduled', started_at: null },
        ],
      },
    });
    const bracketAdvance = {
      findDownstreamMatchIds: vi.fn(async () => ['sf-1']),
      clearDownstreamOf: vi.fn(async () => {}),
    };
    const service = new MatchForfeitsService(
      db as never,
      undefined,
      undefined,
      bracketAdvance as never,
      undefined,
      undefined,
      fighterStatusDouble(),
    );
    return { db, service };
  };

  it.each([
    ['the record, never "not found"', 'match_forfeits', '*', 'the read of match_forfeits'],
    ['the lock and the sides', 'matches', LOCK_AND_SIDES, 'the read of matches'],
    [
      'the fed bouts, never "none fought"',
      'matches',
      'id, status, started_at',
      'the read of matches',
    ],
  ])('a blip on %s is a 500, and nothing is written', async (_what, table, select, words) => {
    quietDatabaseLog();
    const { db, service } = takeBack();
    blipOn(db, table, select);

    const error = await failureOf(service.voidForfeit('forfeit-1'));

    expect(error).toEqual(BLIP(words));
    expect(db.writes).toEqual([]);
  });
});

describe('GET /matches/:id/forfeit: the organiser’s read of the cascade (1162)', () => {
  const child = {
    id: 'forfeit-2',
    match_id: 'match-1',
    forfeiting_registration_id: 'reg-red',
    parent_forfeit_id: 'forfeit-1',
    voided_at: null,
  };

  it.each([
    ['the count of the bouts its void reopens', 'id', true],
    ['the record that withdrew the Fighter', 'voided_at', false],
  ])('a blip on %s is a 500, never "none"', async (_what, select, counted) => {
    quietDatabaseLog();
    const db = mockSupabase({
      match_forfeits: { rows: [child] },
      matches: { rows: [{ id: 'match-1', ...SIDES }] },
    });
    blipOn(db, 'match_forfeits', select, counted);

    const error = await failureOf(serviceOver(db).getActiveForfeit('match-1'));

    expect(error).toEqual(BLIP('the read of match_forfeits'));
  });

  it('a blip on whether its Fighter left the bout is a 500, never "on it"', async () => {
    quietDatabaseLog();
    const db = mockSupabase({
      match_forfeits: { rows: [child] },
      matches: { rows: [{ id: 'match-1', ...SIDES }] },
    });
    blipOn(db, 'matches', LOCK_AND_SIDES);

    const error = await failureOf(serviceOver(db).getActiveForfeit('match-1'));

    expect(error).toEqual(BLIP('the read of matches'));
  });
});

/**
 * Paul does not show for his round-1 bracket bout; the next reserve may take his place. These
 * reads come after the record is written: a blip is reported, and the bout is forfeited with no
 * reserve. Thrown, it left a live record over a bout never completed, which a retry does not
 * repair; read as "nobody in the bracket", it named a Fighter already there.
 */
describe('a no-show’s reserve: a blip after the record is reported, never thrown (1162)', () => {
  const noShowDoor = () =>
    mockSupabase({
      matches: { rows: [bout('single_elim', 'scheduled')] },
      match_forfeits: { rows: [], returning: { id: 'forfeit-1' } },
      bracket_slots: {
        rows: [
          {
            id: 'slot-1',
            phase_id: 'phase-1',
            round: 1,
            source_a_type: 'seed',
            source_b_type: 'seed',
            registration_a_id: 'reg-paul',
            registration_b_id: 'reg-marc',
          },
        ],
      },
      registrations: {
        rows: [
          { id: 'reg-paul', tournament_id: 'tournament-1', status: 'checked_in', seed: 1 },
          { id: 'reg-marc', tournament_id: 'tournament-1', status: 'checked_in', seed: 2 },
          { id: 'reg-zoe', tournament_id: 'tournament-1', status: 'checked_in', seed: 3 },
        ],
      },
      ...rulesTables(),
    });

  it.each([
    [
      'the bout’s slot',
      'bracket_slots',
      'id, phase_id, round, source_a_type, source_b_type, registration_a_id, registration_b_id',
      'the read of bracket_slots',
    ],
    [
      'who holds a slot',
      'bracket_slots',
      'registration_a_id, registration_b_id',
      'the read of bracket_slots',
    ],
    ['the reserves', 'registrations', 'id, status, seed, bib_number', 'the read of registrations'],
  ])(
    'a blip on %s: the bout is forfeited, no reserve, one report',
    async (_w, table, select, words) => {
      quietDatabaseLog();
      vi.mocked(captureApiException).mockClear();
      const db = noShowDoor();
      blipOn(db, table, select);

      await serviceOver(db).createForfeit('match-1', { ...PAUL_WITHDRAWS, reason: 'voluntary' });

      expect(captureApiException).toHaveBeenCalledTimes(1);
      expect(captureApiException).toHaveBeenCalledWith(BLIP(words), { door: 'matches/forfeit' });
      expect(writesTo(db, 'bracket_slots')).toEqual([]);
      expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
        expect.objectContaining({ status: 'completed', winner_registration_id: 'reg-marc' }),
      ]);
    },
  );

  it('with every read answered, Zoe takes Paul’s place and the bout is not completed', async () => {
    const db = noShowDoor();

    await serviceOver(db).createForfeit('match-1', { ...PAUL_WITHDRAWS, reason: 'voluntary' });

    expect(writesTo(db, 'bracket_slots').map((write) => write.row)).toEqual([
      expect.objectContaining({ registration_a_id: 'reg-zoe' }),
    ]);
    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
      expect.objectContaining({ red_registration_id: 'reg-zoe' }),
    ]);
  });
});
