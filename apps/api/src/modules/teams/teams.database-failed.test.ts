/**
 * What a team door answers when the database fails or refuses for a reason the door does not
 * name (rulings 1147, 1149): our own sentence, never the database's text. A refusal the request's
 * data caused is the 400 `database_refused`; anything else is a fault in our words, a 500.
 * The named answers (409 `team_name_taken`, `team_in_bouts`, `entrant_kind_mismatch`) are
 * `teams.service.test.ts`'s. Split from it for its line budget.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, type ChainResult } from '../../common/testing/supabase-chain';
import { TeamsService } from './teams.service';

const T_A = '55555555-5555-4555-8555-555555555555';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const lyon = {
  id: LYON,
  tournament_id: T_A,
  name: 'Lyon Blades',
  slug: 'lyon-blades',
  size: 3,
  seed: 1,
  color: 'red',
  logo_url: null,
};
/** The list as an organiser reads it: every finding (C12). */
const ORGANISER = async () => true;
const REFUSED_BODY = { code: 'database_refused', message: 'The database refused this request.' };

const failed = (code: string | undefined, message: string): ChainResult => ({
  data: null,
  error: { ...(code ? { code } : {}), message } as never,
});

function setup(teams: ChainResult | ChainResult[]) {
  const db = mockSupabase({
    tournaments: {
      rows: [
        {
          id: T_A,
          max_participants: null,
          team_default_size: 3,
          entrant_kind: 'team',
          team_rules: [],
        },
      ],
    },
    teams,
    matches: { rows: [] },
    bracket_slots: { rows: [] },
  });
  return new TeamsService({ service: db.service } as never, {} as never);
}

const failureOf = (work: Promise<unknown>) => work.catch((e: unknown) => e);

describe('a team door the database fails', () => {
  it('a failed page of the rosters is a fault in our words, never an empty list', async () => {
    quietFailedCalls();
    const error = await failureOf(
      setup(failed(undefined, 'connection reset')).list(T_A, ORGANISER),
    );
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('a paged read of the team rosters: no code');
  });

  it('a page of the rosters the database refused is the 400 database_refused', async () => {
    quietFailedCalls();
    const teams = setup(failed('22P02', 'invalid input syntax for type uuid: "x"'));
    const error = await failureOf(teams.list(T_A, ORGANISER));
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual(REFUSED_BODY);
  });

  it('a save refused by a check that is not the kind trigger is the 400 database_refused', async () => {
    quietFailedCalls();
    const teams = setup([
      { data: lyon, error: null },
      failed('23514', 'new row for relation "teams" violates check constraint "teams_size_check"'),
    ]);
    const error = await failureOf(teams.update(T_A, LYON, { name: 'Grenoble' }));
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual(REFUSED_BODY);
  });

  it('a delete that fails for no reason of the request is a fault in our words', async () => {
    quietFailedCalls();
    const teams = setup([{ data: lyon, error: null }, failed('42501', 'permission denied')]);
    const error = await failureOf(teams.remove(T_A, LYON));
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('the write of teams: insufficient_privilege (42501)');
  });
});
