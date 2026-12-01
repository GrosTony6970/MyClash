import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { recordedResultDiverged } from './recorded-result';

/**
 * Whether a forfeit's bout moved off what its record produced: asked before a take-back writes the
 * state the record found. Paul (red) forfeited to Marc (blue).
 */

const FORFEITED = {
  status: 'completed',
  red_score: 0,
  blue_score: 7,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  ended_at: '2026-11-30T10:00:00+00:00',
  end_reason: 'forfeit',
};
const WAITING = {
  status: 'scheduled',
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
};
const RUNNING = { ...WAITING, status: 'running', red_score: 1 };
const FOUGHT = { ...FORFEITED, red_score: 5, blue_score: 3, end_reason: 'points' };
const WON_BY_PAUL = { ...FORFEITED, winner_registration_id: 'reg-paul' };

const RECORD = {
  id: 'forfeit-paul',
  match_id: 'match-1',
  reason: 'voluntary',
  forfeiting_registration_id: 'reg-paul',
  forfeiting_team_id: null,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  previous_match_state: WAITING as Record<string, unknown>,
  resulting_match_state: {} as Record<string, unknown>,
};

const asked = (record: object, bout: object | null) => {
  const db = mockSupabase({ matches: { rows: bout ? [{ id: 'match-1', ...bout }] : [] } });
  const answer = recordedResultDiverged(db.service as never, 'match-1', record as never);
  return { db, answer };
};

describe('a record that kept its result', () => {
  const stamped = (result: object) => ({ ...RECORD, resulting_match_state: result });

  it.each([
    ['holds it', FORFEITED, FORFEITED, false],
    ['was ended at another form of the time', FORFEITED, { ...FORFEITED, ended_at: 'x' }, false],
    ['was fought since', FORFEITED, FOUGHT, true],
    ['was fought since the reserve took the place', WAITING, FOUGHT, true],
  ])('the bout %s', async (_, result, bout, moved) => {
    const { db, answer } = asked(stamped(result), bout);
    await expect(answer).resolves.toBe(moved);
    expect(selectsFor(db.from, 'matches')).toEqual([
      'status, red_score, blue_score, winner_registration_id, winner_team_id, ended_at, end_reason',
    ]);
  });
});

describe('a record that kept none: its send stopped before the stamp', () => {
  it.each([
    // [the bout now, the state the record found, the bout as it stands, moved]
    ['completed by it', WAITING, FORFEITED, false],
    ['completed by it, its scores read otherwise', WAITING, { ...FORFEITED, blue_score: 5 }, false],
    ['still as it found it', WAITING, WAITING, false],
    ['still as a sparse snapshot found it', {}, WAITING, false],
    ['an override not written yet', FOUGHT, FOUGHT, false],
    ['in play then and now', { ...RUNNING, status: 'paused' }, RUNNING, false],
    ['in play now, waiting then', WAITING, RUNNING, true],
    ['in play now, ended then', FOUGHT, RUNNING, true],
    ['fought since', WAITING, FOUGHT, true],
    ['fought since, in play then', RUNNING, FOUGHT, true],
    ['ended by a forfeit of another', WAITING, WON_BY_PAUL, true],
  ])('the bout %s', async (_, found, bout, moved) => {
    await expect(asked({ ...RECORD, previous_match_state: found }, bout).answer).resolves.toBe(
      moved,
    );
  });

  it('the bout is gone: nothing to compare', async () => {
    await expect(asked(RECORD, null).answer).resolves.toBeNull();
  });
});
