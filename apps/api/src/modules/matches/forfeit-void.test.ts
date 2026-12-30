import { describe, expect, it } from 'vitest';
import { HttpException } from '@nestjs/common';
import { mockSupabase, selectsFor, type ChainResult } from '../../common/testing/supabase-chain';
import {
  assertForfeitsVoidableHere,
  readActiveForfeits,
  voidForfeitRecords,
  type ActiveForfeitRecord,
} from './forfeit-void';

/**
 * A Reset or a Reopen voids its bout's forfeit only when that record reached nothing beyond the
 * bout. Every read it decides on is checked: a read that failed answered "no record" or "nobody
 * out", and the record was voided where nothing settles.
 */

const FAILED: ChainResult = { data: null, error: { message: 'connection lost' } };

const record: ActiveForfeitRecord = {
  id: 'f-1',
  matchId: 'm-1',
  forfeitingRegistrationId: 'reg-a',
  forfeitingTeamId: null,
  fighterOutcome: null,
  autoCreated: false,
  override: false,
  decision: false,
};

const serverError = (error: unknown) => {
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(HttpException);
};

describe('the reads a Reset or a Reopen decides on', () => {
  it('a failed read of the bouts’ records is a server error, never "no record"', async () => {
    const db = mockSupabase({ match_forfeits: FAILED });
    serverError(await readActiveForfeits(db.service as never, ['m-1']).catch((err) => err));
  });

  it('a failed read of whether the fighter is out is a server error, never "in"', async () => {
    const db = mockSupabase({ registrations: FAILED, match_forfeits: { rows: [] } });
    serverError(await assertForfeitsVoidableHere(db.service as never, [record]).catch((e) => e));
  });

  it('a failed read of the records under it is a server error, never "none"', async () => {
    const db = mockSupabase({
      registrations: { rows: [{ id: 'reg-a', status: 'checked_in' }] },
      match_forfeits: FAILED,
    });
    serverError(await assertForfeitsVoidableHere(db.service as never, [record]).catch((e) => e));
  });

  it('a void the database refuses is a server error, never a void that "took"', async () => {
    const db = mockSupabase({ match_forfeits: FAILED });
    serverError(await voidForfeitRecords(db.service as never, [record], {}).catch((e) => e));
  });

  it('a team record asks no Fighter whether they are out: it names no Registration', async () => {
    // No `registrations` table: a read of it, `.in('id', [null])`, would throw here.
    const db = mockSupabase({ match_forfeits: { rows: [] } });
    const team = { ...record, forfeitingRegistrationId: null, forfeitingTeamId: 'team-a' };
    await expect(assertForfeitsVoidableHere(db.service as never, [team])).resolves.toBeUndefined();
  });

  it('reads each live record with its side, a Registration or a team', async () => {
    const db = mockSupabase({
      match_forfeits: {
        rows: [
          {
            id: 'f-team',
            match_id: 'm-1',
            forfeiting_registration_id: null,
            forfeiting_team_id: 'team-a',
            fighter_outcome: null,
            auto_created: false,
            reason: 'referee_decision',
            score_policy: 'keep_current',
            voided_at: null,
            replaced_at: null,
          },
          // Voided, and closed by a reserve (ruling 1215): neither is a live record of the bout.
          { id: 'f-void', match_id: 'm-1', voided_at: '2026-11-25T10:00:00Z', replaced_at: null },
          { id: 'f-closed', match_id: 'm-1', voided_at: null, replaced_at: '2026-11-25T10:00:00Z' },
        ],
      },
    });
    const records = await readActiveForfeits(db.service as never, ['m-1']);
    expect(records).toEqual([
      {
        id: 'f-team',
        matchId: 'm-1',
        forfeitingRegistrationId: null,
        forfeitingTeamId: 'team-a',
        fighterOutcome: null,
        autoCreated: false,
        override: true,
        decision: true,
      },
    ]);
    expect(selectsFor(db.from, 'match_forfeits')).toEqual([
      'id, match_id, forfeiting_registration_id, forfeiting_team_id, fighter_outcome, auto_created, reason, score_policy, matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)',
    ]);
  });

  // Ruling 1215: a reserve took Paul's place, and the close of his forfeit failed.
  it.each([
    ['whose Fighter left the bout is none of its live ones', 'reg-paul', 'reg-chloe', []],
    ['whose Fighter is on it is', 'reg-paul', 'reg-paul', ['f-1']],
  ])('a record %s', async (_, forfeiting, red, kept) => {
    const matches = {
      red_registration_id: red,
      red_team_id: null,
      blue_registration_id: 'reg-marc',
    };
    const row = { id: 'f-1', match_id: 'm-1', forfeiting_registration_id: forfeiting };
    const db = mockSupabase({
      match_forfeits: { rows: [{ ...row, voided_at: null, replaced_at: null, matches }] },
    });

    const records = await readActiveForfeits(db.service as never, ['m-1']);

    expect(records.map(({ id }) => id)).toEqual(kept);
  });

  // Paul lost by a referee's decision, then left the Tournament: his exit is not that record's.
  it('of a Fighter who is out, takes back a decided result and refuses a forfeit', async () => {
    const db = mockSupabase({
      registrations: { rows: [{ id: 'reg-a', status: 'withdrawn' }] },
      match_forfeits: { rows: [] },
    });
    const ask = (override: boolean) =>
      assertForfeitsVoidableHere(db.service as never, [{ ...record, override }]);
    await expect(ask(true)).resolves.toBeUndefined();
    await expect(ask(false)).rejects.toMatchObject({
      response: { code: 'forfeit_withdrew_fighter' },
    });
  });

  it('reads that answer let a record of its bout alone through', async () => {
    const db = mockSupabase({
      registrations: { rows: [{ id: 'reg-a', status: 'checked_in' }] },
      match_forfeits: { rows: [] },
    });
    await expect(
      assertForfeitsVoidableHere(db.service as never, [record]),
    ).resolves.toBeUndefined();
  });
});
