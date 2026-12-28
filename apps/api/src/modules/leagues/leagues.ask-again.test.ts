/**
 * A club asks a League to take a Tournament the League already holds.
 *
 * The story: Paul opens the Leagues page in the morning. At noon the League links the Longsword
 * itself. Paul's page still offers it, and he presses "Attach". The request put the link back to
 * "requested": the Tournament left the League's list, and its points stayed in the table. Now nothing
 * changes, and Paul is told.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  writesTo,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { LeaguesService } from './leagues.service';

const linkOf = (status: string) => ({
  ...{ id: 'link-1', league_id: 'league-fr', tournament_id: 't-long', status },
});

function ask(links: TableSeed | ChainResult[]) {
  const db = mockSupabase({
    tournaments: {
      rows: [
        {
          ...{ id: 't-long', name: 'Longsword', entrant_kind: 'individual', event_id: 'e1' },
          events: { organization_id: 'org-lyon', event_kind: 'standard', status: 'published' },
        },
      ],
    },
    league_tournament_links: links as TableSeed,
  });
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const service = new LeaguesService(db as never, orgs as never, {} as never);
  const answer = service.requestTournamentLink('league-fr', 't-long', 'paul').then(
    (row) => row as Record<string, unknown>,
    (error: unknown) => error,
  );
  const writes = () => writesTo(db, 'league_tournament_links');
  return { answer, writes };
}

const NONE: ChainResult = { data: null, error: null };
const TAKEN: ChainResult = { data: null, error: { code: '23505', message: 'duplicate key' } };

const expectRefused = async (answer: Promise<unknown>) => {
  const error = await answer;
  expect(error).toBeInstanceOf(ConflictException);
  expect((error as ConflictException).getResponse()).toMatchObject({
    reason: 'already_in_league',
  });
};

describe('asking for a Tournament the League already holds', () => {
  it('is refused by name, and no write can touch an approved link', async () => {
    const { answer, writes } = ask([NONE, TAKEN, NONE]);
    await expectRefused(answer);
    expect(writes().map((write) => write.op)).toEqual(['update', 'insert', 'update']);
    for (const { filters } of writes().filter((write) => write.op === 'update')) {
      expect(filters.map(({ method, args }) => [method, ...args])).toEqual([
        ['eq', 'league_id', 'league-fr'],
        ['eq', 'tournament_id', 't-long'],
        ['neq', 'status', 'approved'],
      ]);
    }
  });

  it.each(['rejected', 'removed', 'requested'])('one that is %s is asked again', async (status) => {
    const { answer, writes } = ask({ rows: [linkOf(status)] });
    expect(await answer).toMatchObject({ id: 'link-1' });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      ...{ op: 'update', row: { status: 'requested', requested_by_user_id: 'paul' } },
    });
  });

  it('one never asked for is a new request', async () => {
    const { answer, writes } = ask([NONE, { data: linkOf('requested'), error: null }]);
    expect(await answer).toMatchObject({ status: 'requested' });
    expect(writes()[1]).toMatchObject({ op: 'insert', row: { status: 'requested' } });
  });

  it('two members of a club ask at once: the second finds the first request, and is no refusal', async () => {
    const { answer } = ask([NONE, TAKEN, { data: linkOf('requested'), error: null }]);
    expect(await answer).toMatchObject({ status: 'requested' });
  });
});
