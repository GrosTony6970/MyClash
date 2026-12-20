import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { MatchesService } from './matches.service';

/**
 * The status door (`PATCH /matches/:id/status`). No screen sends it today.
 *
 * It puts no bout in play (S9; its DTO refuses running and paused): set there,
 * a bout ran with no clock row and no count. The clock's Start and Reopen are
 * the ways in, and the Reopen reads the sheet again (rulings 331, 332, 338).
 */
const BOUT = 'm1';
const COMPLETED = {
  id: BOUT,
  status: 'completed',
  red_registration_id: 'red',
  blue_registration_id: 'blue',
  red_team_id: null,
  blue_team_id: null,
  winner_registration_id: 'red',
  end_reason: 'forfeit',
  ended_at: '2026-04-25T09:01:00.000Z',
};
const SCHEDULED = {
  id: BOUT,
  status: 'scheduled',
  red_registration_id: 'red',
  blue_registration_id: 'blue',
  red_team_id: null,
  blue_team_id: null,
  winner_registration_id: null,
  end_reason: null,
  ended_at: null,
};
const NOT_COMPLETED = { method: 'neq', args: ['status', 'completed'] };

function setup(bout: Record<string, unknown> = COMPLETED) {
  const db = mockSupabase({ matches: { rows: [bout] } });
  const completion = {
    onMatchUncompleted: vi.fn().mockResolvedValue(undefined),
    onMatchCompleted: vi.fn().mockResolvedValue(undefined),
    onMatchVoided: vi.fn().mockResolvedValue(undefined),
  };
  const scoring = { clockAction: vi.fn().mockResolvedValue({ status: 'halted' }) };
  const service = new MatchesService(
    db as never,
    scoring as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined,
    completion as never,
  );
  return { db, scoring, completion, service };
}

describe('MatchesService.updateStatus: completed is the one status it writes (S9)', () => {
  it('completed on a completed bout is still written, with no such filter', async () => {
    const { db, service } = setup();

    await service.updateStatus(BOUT, { status: 'completed', winnerSideId: 'red' });

    const [write] = writesTo(db, 'matches');
    expect(Object.keys(write?.row as Record<string, unknown>).sort()).toEqual([
      'end_reason',
      'ended_at',
      'status',
      'updated_at',
      'winner_registration_id',
      'winner_team_id',
    ]);
    expect(write?.filters).not.toContainEqual(NOT_COMPLETED);
  });

  // Ruling 1010: a result by hand is its winner alone. An old reason kept beside it overrode it:
  // `max_doubles` read as a loss for both, `time_limit` let a correction decide the bout again.
  it('clears the reason the bout ended before, so the named winner is the result', async () => {
    const { db, service } = setup({ ...COMPLETED, end_reason: 'max_doubles' });

    await service.updateStatus(BOUT, { status: 'completed', winnerSideId: 'blue' });

    expect(writesTo(db, 'matches')[0]?.row).toMatchObject({
      winner_registration_id: 'blue',
      end_reason: null,
    });
  });

  // Ruling 1010: the winner is one of the bout's two sides, or nothing is written.
  it('refuses a winner who is not in the bout, and writes nothing', async () => {
    const { db, completion, service } = setup(SCHEDULED);

    await expect(
      service.updateStatus(BOUT, { status: 'completed', winnerSideId: 'someone-else' }),
    ).rejects.toMatchObject({ response: { code: 'winner_not_in_bout' } });

    expect(writesTo(db, 'matches')).toEqual([]);
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('reads the two sides it checks the winner against', async () => {
    const { db, service } = setup(SCHEDULED);

    await service.updateStatus(BOUT, { status: 'completed', winnerSideId: 'blue' });

    expect(selectsFor(db.from, 'matches')[0]).toBe(
      'red_registration_id, red_team_id, blue_registration_id, blue_team_id',
    );
  });

  it('completed with a winner writes the winner, then hands off', async () => {
    const { db, completion, service } = setup(SCHEDULED);

    await service.updateStatus(BOUT, { status: 'completed', winnerSideId: 'blue' });

    expect(writesTo(db, 'matches')[0]?.row).toMatchObject({
      status: 'completed',
      winner_registration_id: 'blue',
      winner_team_id: null,
    });
    expect(completion.onMatchCompleted.mock.calls).toEqual([[BOUT]]);
  });
});

describe('MatchesService.voidMatch', () => {
  it('a voided bout keeps the result it was voided with', async () => {
    const { db, service } = setup();

    await service.voidMatch(BOUT);

    const [write] = writesTo(db, 'matches');
    expect(Object.keys(write?.row as Record<string, unknown>).sort()).toEqual([
      'status',
      'updated_at',
    ]);
    expect(write?.filters).not.toContainEqual(NOT_COMPLETED);
  });

  it('still takes a completed bout out of what it fed, before the write', async () => {
    const { db, completion, service } = setup();
    const actor = { userId: 'u1' };
    const writesWhenAsked: number[] = [];
    completion.onMatchUncompleted.mockImplementation(
      async () => void writesWhenAsked.push(db.writes.length),
    );

    await service.voidMatch(BOUT, actor, true);

    expect(completion.onMatchUncompleted.mock.calls).toEqual([
      [BOUT, { actor, discardDependents: true, reason: 'match status set to voided' }],
    ]);
    expect(writesWhenAsked).toEqual([0]);
  });

  // S4: a void can end a Tournament's last part as a result does (the last Pool bout of a
  // Pools-only Tournament), so the completion owner is told, after the write.
  it('tells the completion owner the bout was voided, after the write, and nothing else', async () => {
    const { db, completion, service } = setup(SCHEDULED);
    const writesWhenAsked: number[] = [];
    completion.onMatchVoided.mockImplementation(
      async () => void writesWhenAsked.push(db.writes.length),
    );

    await service.voidMatch(BOUT);

    expect(completion.onMatchVoided.mock.calls).toEqual([[BOUT]]);
    expect(writesWhenAsked).toEqual([1]);
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
  });
});

/**
 * A round prepared and not drawn holds bouts with nobody in them. One voided there kept its status
 * when the draw wrote its two names: Anna and Ben got a bout already voided.
 */
describe('MatchesService.voidMatch on a bout with nobody in it', () => {
  const NOBODY = { ...SCHEDULED, red_registration_id: null, blue_registration_id: null };

  it('in a Pool: 409 round_not_drawn, and nothing is written', async () => {
    const { db, completion, service } = setup({ ...NOBODY, pool_id: 'pool-5' });

    await expect(service.voidMatch(BOUT)).rejects.toMatchObject({
      status: 409,
      response: { code: 'round_not_drawn' },
    });

    expect(db.writes).toEqual([]);
    expect(completion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(selectsFor(db.from, 'matches')).toEqual([
      'pool_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id',
    ]);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['id', BOUT]]);
  });

  it.each([
    ['a bracket bout with nobody in it yet', { ...NOBODY, pool_id: null }],
    ['a Pool bout of two Fighters', { ...SCHEDULED, pool_id: 'pool-5' }],
    [
      'a Pool bout of two teams',
      { ...NOBODY, pool_id: 'pool-5', red_team_id: 'lyon', blue_team_id: 'nice' },
    ],
  ])('%s is voided as before', async (_, bout) => {
    const { db, service } = setup(bout);

    await service.voidMatch(BOUT);

    expect(writesTo(db, 'matches')[0]?.row).toMatchObject({ status: 'voided' });
  });
});

describe('MatchesService.clockAction', () => {
  it('goes through the door that reads the sheet (ruling 331)', async () => {
    const { scoring, service } = setup();
    const actor = { userId: 'u1' };

    await expect(service.clockAction(BOUT, 'reopen', 'why', actor, true)).resolves.toEqual({
      status: 'halted',
    });

    expect(scoring.clockAction.mock.calls).toEqual([[BOUT, 'reopen', 'why', actor, true]]);
  });
});
