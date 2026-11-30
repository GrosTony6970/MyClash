import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { blip, blipOnWrite, door, DOOR, reports, updates } from './match-forfeits.reserve.fixtures';
import { teamBout } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The shape of ruling 1205, for every step of the forfeit door after its record and its completed
 * bout are saved: a failure is reported once (door `matches/forfeit`), the forfeit stands and the
 * door answers. Thrown, it answered 500 over a saved forfeit, and the panel's second press met
 * "Match is already closed". The completion of the bout itself still throws: a bout in play under
 * its record is no success. So does the status settle (ruling 1212, `match-forfeits.settle.test.ts`).
 */

beforeEach(() => {
  vi.mocked(captureApiException).mockClear();
  // The failures are driven on purpose: their lines are the door's and the Database logger's.
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('the forfeit door answers done when a step after its record fails', () => {
  it('the write of the bouts it feeds', async () => {
    const { db, status, forfeit } = door('single_elim');
    blipOnWrite(db, 'match_forfeits', (row) => 'downstream_match_ids' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of match_forfeits')]);
    expect(status.calls).toHaveLength(1);
  });

  it('the stamp of its result: the settle still runs', async () => {
    const { db, status, forfeit } = door('pool');
    blipOnWrite(db, 'match_forfeits', (row) => 'resulting_match_state' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([
      [
        expect.objectContaining({ message: expect.stringContaining('did not keep its result') }),
        DOOR,
      ],
    ]);
    expect(status.calls).toHaveLength(1);
  });

  it('the hand-on of a bracket bout: the stamp and the settle still run', async () => {
    const { db, completion, status, forfeit } = door('single_elim');
    const fault = new Error('bracket down');
    completion.onMatchCompleted.mockRejectedValueOnce(fault);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([[fault, DOOR]]);
    expect(updates(db, 'match_forfeits')).toContainEqual(
      expect.objectContaining({ resulting_match_state: expect.anything() }),
    );
    expect(status.calls).toHaveLength(1);
  });

  it('the hand-on of a team’s bout', async () => {
    const { completion, forfeit } = teamBout();
    const fault = new Error('completion down');
    completion.onMatchCompleted.mockRejectedValueOnce(fault);

    await expect(forfeit()).resolves.toMatchObject({ forfeiting_team_id: 'team-red' });

    expect(reports()).toEqual([[fault, DOOR]]);
  });
});

it('the completion of the bout still throws: a bout in play is no success to answer', async () => {
  const { db, forfeit } = door('pool');
  blipOnWrite(db, 'matches', (row) => row['status'] === 'completed');

  await expect(forfeit()).rejects.toThrow('was not completed by its forfeit');
  expect(reports()).toEqual([]);
});
