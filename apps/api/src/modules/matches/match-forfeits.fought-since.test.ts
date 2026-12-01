import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';
import { SNAPSHOT_SELECT, teamBout, written } from './match-forfeits.team.fixtures';

/**
 * A forfeit cut short, its bout fought since by the same two Fighters. Ana is hurt at 2-1 and the
 * referee presses Forfeit: the record is saved, the bout's completion meets a blip, and the panel
 * shows an error. Ana says she is fine, they fight on, and she wins 5-3. Her record still holds her
 * out of the Tournament, and a Reset and a Reopen refuse it: the organiser's Void is what ends it,
 * and her 5-3 stands.
 */

const FOUND = { status: 'running', red_score: 2, blue_score: 1 };
const WAITING = { status: 'scheduled', red_score: 0, blue_score: 0 };
const WON_5_3 = {
  status: 'completed',
  red_score: 5,
  blue_score: 3,
  winner_registration_id: 'reg-ana',
  winner_team_id: null,
  ended_at: '2026-11-30T10:20:00+00:00',
  end_reason: 'points',
};
const ANAS = {
  id: 'forfeit-ana',
  match_id: 'match-1',
  tournament_id: 'tournament-1',
  reason: 'injury',
  fighter_outcome: 'withdrawn',
  forfeiting_registration_id: 'reg-ana',
  forfeiting_team_id: null,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  forfeiting_score: 0,
  opponent_score: 6,
  replaced_at: null,
  voided_at: null as string | null,
  previous_match_state: FOUND as Record<string, unknown>,
  resulting_match_state: {} as Record<string, unknown>,
};
const BOUT = {
  id: 'match-1',
  phase_id: 'phase-1',
  locked_at: null as string | null,
  red_registration_id: 'reg-ana',
  red_team_id: null,
  blue_registration_id: 'reg-marc',
  blue_team_id: null,
};

function door(bout: object, record: Record<string, unknown> = ANAS) {
  const db = mockSupabase({
    matches: { rows: [{ ...BOUT, ...bout }] },
    match_forfeits: { rows: [record] },
  });
  const bracket = {
    findDownstreamMatchIds: vi.fn(async () => ['match-next']),
    clearDownstreamOf: vi.fn(async () => {}),
  };
  const status = fighterStatusDouble(undefined, () => db.writes);
  const service = new MatchForfeitsService(
    db as never,
    undefined,
    undefined,
    bracket as never,
    undefined,
    undefined,
    status,
  );
  return { db, bracket, status, service };
}
type Door = ReturnType<typeof door>;

/** Each write: its table, its row, the record it names. */
const writes = ({ db }: Door) =>
  db.writes.map((write) => [write.table, write.row, scopedTo(write, 'id')]);
const settles = ({ status }: Door) =>
  status.calls.map(({ input }) => [input.registrationId, input.boutsPutBack]);
const THE_VOID = [
  'match_forfeits',
  expect.objectContaining({ voided_at: expect.any(String), voided_by_user_id: 'org-1' }),
  'forfeit-ana',
];
const ORGANISER = { userId: 'org-1' };

beforeEach(() => {
  quietFailedCalls();
});

describe('the Void of a forfeit cut short, its bout moved on since', () => {
  it.each([
    // [the bout, what it is now, what the record found]
    ['won 5-3 by Ana, found in play', WON_5_3, FOUND],
    ['won 5-3 by Ana, found waiting', WON_5_3, WAITING],
    ['lost by Ana', { ...WON_5_3, winner_registration_id: 'reg-marc' }, FOUND],
    ['in play now, found waiting', { ...FOUND, status: 'paused' }, WAITING],
    // The take-back reads neither column: the proof is that nothing but the record is written.
    ['of a Pool, won 5-3 by Ana', { ...WON_5_3, pool_id: 'pool-1', bracket_slot_id: null }, FOUND],
    ['of a bracket, won 5-3 by Ana', { ...WON_5_3, bracket_slot_id: 'slot-1' }, FOUND],
  ])('%s: the record is voided, the bout is left alone, Ana is settled', async (_, bout, found) => {
    const opened = door(bout, { ...ANAS, previous_match_state: found });

    await expect(opened.service.voidForfeit('forfeit-ana', ORGANISER)).resolves.toMatchObject({
      cascaded_forfeit_count: 0,
    });

    // No bout, no slot and no bout it feeds is written.
    expect(writes(opened)).toEqual([THE_VOID]);
    expect(opened.bracket.findDownstreamMatchIds).not.toHaveBeenCalled();
    expect(opened.bracket.clearDownstreamOf).not.toHaveBeenCalled();
    // Her bout is not said put back, or her opponent, when out, forfeited it.
    expect(settles(opened)).toEqual([['reg-ana', undefined]]);
    expect(selectsFor(opened.db.from, 'matches')).toEqual([
      'locked_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id',
      SNAPSHOT_SELECT,
    ]);
  });

  it('is settled after the record is voided', async () => {
    const opened = door(WON_5_3);

    await opened.service.voidForfeit('forfeit-ana');

    expect(opened.status.calls.map(({ writesBefore }) => writesBefore.length)).toEqual([1]);
  });

  it('by the undo of a card, whose door settles: voided, not settled here', async () => {
    const opened = door(WON_5_3);

    await opened.service.voidForfeit('forfeit-ana', ORGANISER, { settledByCaller: true });

    expect(writes(opened)).toEqual([THE_VOID]);
    expect(settles(opened)).toEqual([]);
  });

  it('sent again once voided: settled, then refused', async () => {
    const opened = door(WON_5_3, { ...ANAS, voided_at: '2026-11-30T10:30:00Z' });

    await expect(opened.service.voidForfeit('forfeit-ana')).rejects.toThrow('already voided');

    expect(opened.db.writes).toEqual([]);
    expect(opened.status.calls.map(({ input }) => input.registrationId)).toEqual(['reg-ana']);
  });

  it('a locked bout: refused, and nothing is written', async () => {
    const opened = door({ ...WON_5_3, locked_at: '2026-11-30T10:30:00Z' });

    await expect(opened.service.voidForfeit('forfeit-ana')).rejects.toThrow('Match is locked');

    expect(opened.db.writes).toEqual([]);
  });

  it('a bout found fought over a result its record kept: refused, and nothing is written', async () => {
    const kept = { ...WON_5_3, red_score: 0, blue_score: 6, end_reason: 'forfeit' };
    const opened = door(WON_5_3, { ...ANAS, resulting_match_state: kept });

    await expect(opened.service.voidForfeit('forfeit-ana')).rejects.toThrow(
      'the match has been replayed',
    );

    expect(opened.db.writes).toEqual([]);
    expect(settles(opened)).toEqual([]);
  });

  it('a bout still in play as the record found it is put back, as before', async () => {
    const opened = door({ ...FOUND, status: 'paused' });
    opened.bracket.findDownstreamMatchIds.mockResolvedValue([]);

    await opened.service.voidForfeit('forfeit-ana');

    expect(writesTo(opened.db, 'matches').map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'running', red_score: 2, blue_score: 1 }),
    ]);
    expect(settles(opened)).toEqual([['reg-ana', ['match-1']]]);
  });

  it('a team’s: voided, its bout left alone and handed to nobody', async () => {
    const { db, service, completion } = teamBout({
      bout: {
        status: 'completed',
        red_score: 5,
        blue_score: 3,
        winner_team_id: 'team-red',
        end_reason: 'points',
      },
      history: [
        {
          ...ANAS,
          id: 'ff-team',
          match_id: 'm1',
          reason: 'voluntary',
          fighter_outcome: null,
          forfeiting_registration_id: null,
          forfeiting_team_id: 'team-red',
          winner_registration_id: null,
          winner_team_id: 'team-blue',
        },
      ],
    });

    await service.voidForfeit('ff-team');

    expect(written(db, 'matches', 'update')).toEqual([]);
    expect(written(db, 'match_forfeits', 'update')).toEqual([
      expect.objectContaining({ voided_at: expect.any(String) }),
    ]);
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
  });
});
