/**
 * A team create is judged for its size (slice 7a, Call 4): a size outside the Tournament's `size`
 * rule is a 409 `team_composition` before the insert, never acceptable (a team not yet made has no
 * bout, so no lock is read).
 *
 * The story: Marc's team Tournament holds "teams of 3 exactly", default size 3. He makes Lyon.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { mockSupabase, queriedTables, writesTo } from '../../common/testing/supabase-chain';
import { TeamsService } from './teams.service';

const T = '55555555-5555-4555-8555-555555555555';

function setup(teamRules: unknown) {
  const db = mockSupabase({
    tournaments: {
      rows: [
        {
          id: T,
          max_participants: null,
          team_default_size: 3,
          entrant_kind: 'team',
          team_rules: teamRules,
        },
      ],
    },
    teams: { rows: [], returning: { id: 'new-team', logo_url: null } },
  });
  return { db, teams: new TeamsService({ service: db.service } as never, {} as never) };
}

const SIZE_3 = [{ kind: 'size', min: 3, max: 3 }];

describe('the create of a team, under a size rule', () => {
  it('a size of 4 under 3 to 3: 409 with the size finding, not acceptable; nothing written', async () => {
    const { db, teams } = setup(SIZE_3);
    const error = await teams.create(T, { name: 'Lyon', size: 4 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      reason: 'team_composition',
      message: 'This team breaks a team rule of its Tournament.',
      findings: [
        {
          kind: 'size',
          status: 'breaks',
          numbers: { size: 4, min: 3, max: 3 },
          personIds: [],
          reason: null,
          acceptable: false,
          accepted: false,
        },
      ],
    });
    expect(writesTo(db, 'teams')).toEqual([]);
    expect(queriedTables(db.from)).not.toContain('matches');
  });

  it('the default size 3: created', async () => {
    const { db, teams } = setup(SIZE_3);
    expect(await teams.create(T, { name: 'Lyon' })).toMatchObject({ size: 3 });
    expect(writesTo(db, 'teams')).toHaveLength(1);
  });

  it('stored rules that cannot be read hold no size: created (Call 10)', async () => {
    const { db, teams } = setup({});
    await teams.create(T, { name: 'Lyon', size: 4 });
    expect(writesTo(db, 'teams')).toHaveLength(1);
  });
});
