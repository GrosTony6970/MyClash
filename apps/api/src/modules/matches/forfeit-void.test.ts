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
      },
    ]);
    expect(selectsFor(db.from, 'match_forfeits')).toEqual([
      'id, match_id, forfeiting_registration_id, forfeiting_team_id, fighter_outcome, auto_created',
    ]);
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
