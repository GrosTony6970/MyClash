/**
 * A Tournament's kind of entrant, checked against the kind in force (`tournament-kind.ts`).
 *
 * The story: Lyon opens "Team Longsword". A team Tournament has no waitlist and takes no forfeit
 * rules (ruling 972 governs a team's cards); an individual one has no team size and no blind line-up.
 * A switch of kind clears the columns the other kind owns.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import {
  assertFitsKind,
  countTournamentEntrants,
  kindColumnsOfSave,
  kindInForce,
} from './tournament-kind';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

/** The 400's body, or null when the body fits. */
function refusalOf(...args: Parameters<typeof assertFitsKind>) {
  try {
    assertFitsKind(...args);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse();
  }
}

describe('assertFitsKind', () => {
  it('refuses a waitlist cap on a team Tournament', () => {
    expect(refusalOf('team', { maxWaitlist: 4 })).toEqual({
      code: 'entrant_kind_field',
      field: 'maxWaitlist',
      message: 'A team Tournament has no waitlist.',
    });
    expect(refusalOf('team', { maxWaitlist: 0 })).toMatchObject({ field: 'maxWaitlist' });
  });

  it('takes a team format of two pool rounds, and refuses double elimination (ruling 1427)', () => {
    const twoRounds = {
      ...DEFAULT_FORMAT,
      poolRounds: 2 as const,
      cuts: [{ goOn: 4, by: 'overall' as const, tiers: null }],
    };
    expect(refusalOf('team', { format: twoRounds })).toBeNull();
    expect(
      refusalOf('team', { format: { ...DEFAULT_FORMAT, ending: 'double_elim' as const } }),
    ).toEqual({
      code: 'entrant_kind_field',
      field: 'format',
      message: 'A team Tournament runs no Swiss and no double elimination.',
    });
  });

  it("accepts a team Tournament's cleared waitlist cap, as the Tournament tab sends it", () => {
    expect(refusalOf('team', { maxWaitlist: null })).toBeNull();
    expect(refusalOf('team', {})).toBeNull();
  });

  it('refuses any forfeit rules on a team Tournament, even an empty change', () => {
    expect(refusalOf('team', { forfeitRules: {} })).toEqual({
      code: 'entrant_kind_field',
      field: 'forfeitRules',
      message: 'The forfeit rules do not act on a team Tournament.',
    });
  });

  it('refuses a team size on an individual Tournament, and accepts it cleared', () => {
    expect(refusalOf('individual', { teamDefaultSize: 3 })).toMatchObject({
      field: 'teamDefaultSize',
    });
    expect(refusalOf('individual', { teamDefaultSize: null })).toBeNull();
  });

  it('refuses the blind line-up on an individual Tournament, and accepts it off', () => {
    expect(refusalOf('individual', { blindLineUp: true })).toEqual({
      code: 'entrant_kind_field',
      field: 'blindLineUp',
      message: 'An individual Tournament has no line-up.',
    });
    expect(refusalOf('individual', { blindLineUp: false })).toBeNull();
    expect(refusalOf('team', { blindLineUp: true })).toBeNull();
  });

  it('refuses a team rule on an individual Tournament, and accepts an empty list', () => {
    expect(refusalOf('individual', { teamRules: [{ kind: 'reserves', max: 1 }] })).toEqual({
      code: 'entrant_kind_field',
      field: 'teamRules',
      message: 'An individual Tournament has no team rule.',
    });
    expect(refusalOf('individual', { teamRules: [] })).toBeNull();
    expect(refusalOf('team', { teamRules: [{ kind: 'reserves', max: 1 }] })).toBeNull();
  });

  it("accepts an individual Tournament's waitlist and forfeit rules, and a team's size", () => {
    expect(refusalOf('individual', { maxWaitlist: 4, forfeitRules: {} })).toBeNull();
    expect(refusalOf('team', { teamDefaultSize: 3 })).toBeNull();
  });
});

describe('kindInForce', () => {
  it("is the body's kind when it sends one, else the stored one", () => {
    expect(kindInForce('team', { entrantKind: 'individual' })).toBe('individual');
    expect(kindInForce('individual', { entrantKind: 'team' })).toBe('team');
    expect(kindInForce('team', {})).toBe('team');
    expect(kindInForce('individual', {})).toBe('individual');
  });
});

describe('kindColumnsOfSave', () => {
  // S3: the format is cleared only when a team cannot run it (`teamFormatIssue`).
  it('clears the waitlist cap on a switch to team, and a format a team cannot run', () => {
    const double = { ...DEFAULT_FORMAT, ending: 'double_elim' as const };
    expect(
      kindColumnsOfSave('individual', { entrantKind: 'team', teamDefaultSize: 3 }, double),
    ).toEqual({
      entrant_kind: 'team',
      team_default_size: 3,
      max_waitlist: null,
      format_json: null,
    });
  });

  // Ruling 69: a damaged format no longer fails the switch; it is cleared.
  it('clears a damaged format on a switch to team', () => {
    expect(
      kindColumnsOfSave('individual', { entrantKind: 'team' }, { poolRounds: 9 }),
    ).toMatchObject({ entrant_kind: 'team', format_json: null });
  });

  it('keeps a format a team runs on a switch to team (none, Pools only, two pool rounds)', () => {
    const poolsOnly = { ...DEFAULT_FORMAT, ending: 'none' as const };
    const twoRounds = {
      ...DEFAULT_FORMAT,
      poolRounds: 2 as const,
      cuts: [{ goOn: 8, by: 'overall' as const, tiers: null }],
    };
    for (const stored of [null, poolsOnly, twoRounds]) {
      expect(kindColumnsOfSave('individual', { entrantKind: 'team' }, stored)).toEqual({
        entrant_kind: 'team',
        max_waitlist: null,
      });
    }
  });

  it('clears the team size, the line-up, the rules, the weapons and the Armoury on a switch to individual', () => {
    expect(kindColumnsOfSave('team', { entrantKind: 'individual' }, null)).toEqual({
      entrant_kind: 'individual',
      team_default_size: null,
      blind_line_up: false,
      team_rules: [],
      seat_weapons: [],
      armoury: null,
    });
  });

  it('writes the team rules when sent, and nothing of them when not', () => {
    const rules = [{ kind: 'reserves', max: 1 }];
    expect(kindColumnsOfSave('team', { teamRules: rules }, null)).toEqual({ team_rules: rules });
    expect(kindColumnsOfSave('team', { teamDefaultSize: 3 }, null)).not.toHaveProperty(
      'team_rules',
    );
  });

  it('writes the blind line-up when sent, and nothing of it when not', () => {
    expect(kindColumnsOfSave('team', { blindLineUp: true }, null)).toEqual({ blind_line_up: true });
    expect(kindColumnsOfSave('team', { blindLineUp: false }, null)).toEqual({
      blind_line_up: false,
    });
    expect(kindColumnsOfSave('team', { teamDefaultSize: 3 }, null)).not.toHaveProperty(
      'blind_line_up',
    );
  });

  it('clears nothing when the kind sent is the stored one', () => {
    expect(kindColumnsOfSave('team', { entrantKind: 'team' }, null)).toEqual({
      entrant_kind: 'team',
    });
    expect(kindColumnsOfSave('individual', { entrantKind: 'individual' }, null)).toEqual({
      entrant_kind: 'individual',
    });
  });

  it('writes a team size alone, and nothing for a body without kind fields', () => {
    expect(kindColumnsOfSave('team', { teamDefaultSize: 5 }, null)).toEqual({
      team_default_size: 5,
    });
    expect(kindColumnsOfSave('team', { maxWaitlist: null }, null)).toEqual({});
  });
});

describe('countTournamentEntrants', () => {
  it('counts every Registration whatever its status, and every team, of this Tournament only', async () => {
    const db = mockSupabase({
      registrations: {
        rows: [
          { id: 'r1', tournament_id: 't1', status: 'registered' },
          { id: 'r2', tournament_id: 't1', status: 'checked_in' },
          { id: 'r3', tournament_id: 't1', status: 'waitlist' },
          { id: 'r4', tournament_id: 't1', status: 'withdrawn' },
          { id: 'r5', tournament_id: 't1', status: 'disqualified' },
          { id: 'r6', tournament_id: 't2', status: 'registered' },
        ],
      },
      teams: {
        rows: [
          { id: 'tm1', tournament_id: 't1' },
          { id: 'tm2', tournament_id: 't2' },
        ],
      },
    });

    expect(await countTournamentEntrants(db.service as never, 't1')).toBe(6);
    expect(selectsFor(db.from, 'registrations')).toEqual(['id']);
    expect(selectsFor(db.from, 'teams')).toEqual(['id']);
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual([['tournament_id', 't1']]);
  });

  it.each(['registrations', 'teams'])(
    'a failed count of %s fails in our words, naming that table',
    async (table) => {
      quietFailedCalls();
      const other = table === 'teams' ? 'registrations' : 'teams';
      const db = mockSupabase({
        [table]: { data: null, error: { message: 'boom' } },
        [other]: { rows: [] },
      });
      const err = await countTournamentEntrants(db.service as never, 't1').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(OwnWordsError);
      expect((err as Error).message).toBe(`the read of ${table}: no code`);
    },
  );

  it('a refused count is the 400 database_refused', async () => {
    quietFailedCalls();
    const db = mockSupabase({
      registrations: { data: null, error: { code: '22P02', message: 'invalid input syntax' } },
      teams: { rows: [] },
    });
    const err = await countTournamentEntrants(db.service as never, 't1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: 'The database refused this request.',
    });
  });
});
