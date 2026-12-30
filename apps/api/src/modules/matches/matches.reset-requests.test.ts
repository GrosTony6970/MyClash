import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  supabaseChain,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { MatchesService } from './matches.service';
import { withStampedRules } from '../phases/match-rules.fixtures';

/**
 * A reset voids every hit of its bout, so it ends the requests that wait on
 * them: a finished bout and a bout still running alike (ruling 260).
 *
 * The un-completion owner used to close them, and it runs for a FINISHED bout
 * only. A reset of a running bout voided the hits and closed nothing: a waiting
 * "restore this hit" request still worked, and put a hit back into an empty bout.
 */
const ORGANISER = 'a0000000-0000-4000-8000-000000000004';
const CLOSED = [{ id: 'request-1' }];
const RESET = { confirmation: 'RESET MATCH', reason: 'replay the bout' };

/** What supabase-js answers when the fetch itself failed: no code. */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

function setup(status: string, over: Record<string, TableSeed> = {}) {
  const supabase = mockSupabase(
    ...withStampedRules({
      matches: {
        rows: [
          {
            id: 'match-1',
            locked_at: null,
            status,
            phases: { tournament_id: 't-1', tournaments: { ruleset_code: 'TF_v1' } },
          },
        ],
      },
      exchanges: { rows: [] },
      match_score_corrections: { rows: [] },
      match_penalties: { rows: [] },
      match_protests: { rows: [] },
      match_lineups: { rows: [] },
      match_events: { rows: [] },
      ...over,
    }),
  );
  /** What the reset had written when each step of the guard ran. */
  const seen = { atClose: [] as string[], atTelling: [] as string[] };
  const written = () => supabase.writes.map((write) => write.table);
  const frozen = {
    rejectPendingEditsForMatch: vi.fn(() => {
      seen.atClose = written();
      return Promise.resolve(CLOSED);
    }),
    tellClosedByReset: vi.fn(() => {
      seen.atTelling = written();
      return Promise.resolve();
    }),
  };
  const completion = {
    onMatchUncompleted: vi.fn().mockResolvedValue(undefined),
    pistesMoveOn: vi.fn(),
  };
  const service = new MatchesService(
    supabase as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    frozen as never,
    completion as never,
  );
  return { service, supabase, frozen, completion, seen };
}

describe('a reset ends the requests that wait on its hits (ruling 260)', () => {
  it.each(['running', 'completed', 'scheduled'])(
    'a %s bout: its requests are closed in the name of who reset it',
    async (status) => {
      const s = setup(status);

      await s.service.resetMatch('match-1', RESET, { userId: ORGANISER });

      expect(s.frozen.rejectPendingEditsForMatch.mock.calls).toEqual([[['match-1'], ORGANISER]]);
    },
  );

  it('a pad’s reset names no account', async () => {
    const s = setup('running');

    await s.service.resetMatch('match-1', RESET, { staffAccountId: 'pad-1' });

    expect(s.frozen.rejectPendingEditsForMatch.mock.calls).toEqual([[['match-1'], undefined]]);
  });

  it('the close runs once the hits are voided, and the telling after the last write', async () => {
    const s = setup('running');

    await s.service.resetMatch('match-1', RESET, { userId: ORGANISER });

    expect(s.seen.atClose).toEqual(['exchanges']);
    expect(s.seen.atTelling).toEqual([
      'exchanges',
      'match_penalties',
      'match_score_corrections',
      'match_protests',
      'match_lineups',
      'match_events',
      'matches',
    ]);
    expect(s.frozen.tellClosedByReset.mock.calls).toEqual([[CLOSED]]);
  });

  // Its Fighters' alert may have been dropped while it was in play by mistake ("You are next", ruling 1701).
  it('the bout waits again: its piste is asked who is next, once it is written', async () => {
    const s = setup('running');
    let written: string[] = [];
    s.completion.pistesMoveOn.mockImplementation(() => {
      written = s.supabase.writes.map((write) => write.table);
    });

    await s.service.resetMatch('match-1', RESET, { userId: ORGANISER });

    expect(s.completion.pistesMoveOn.mock.calls).toEqual([[['match-1']]]);
    expect(written).toContain('matches');
  });

  it('hits that could not be voided still count: no request is closed', async () => {
    quietFailedCalls();
    const s = setup('running', {
      exchanges: { data: null, error: { message: 'the database is away' } },
    });

    await expect(
      s.service.resetMatch('match-1', RESET, { userId: ORGANISER }),
    ).rejects.toBeInstanceOf(OwnWordsError);

    expect(s.frozen.rejectPendingEditsForMatch).not.toHaveBeenCalled();
    expect(s.frozen.tellClosedByReset).not.toHaveBeenCalled();
  });

  it('line-ups that could not be voided stop the reset as a fault, before its line and the bout', async () => {
    quietFailedCalls();
    const s = setup('running', {
      match_lineups: { data: null, error: { message: 'the database is away' } },
    });

    await expect(
      s.service.resetMatch('match-1', RESET, { userId: ORGANISER }),
    ).rejects.toBeInstanceOf(OwnWordsError);

    // No `reset_match` line and no bout put back: a resend runs the whole reset again.
    expect(s.supabase.writes.map((write) => write.table)).toEqual([
      'exchanges',
      'match_penalties',
      'match_score_corrections',
      'match_protests',
      'match_lineups',
    ]);
  });

  // The close is saved by then, and a second reset finds no request left to tell about.
  it('a later step that fails still tells who asked: their requests are closed', async () => {
    quietFailedCalls();
    const s = setup('running', {
      match_events: [
        { data: null, error: null },
        { data: null, error: { message: 'sequence conflict' } },
      ],
    });

    await expect(s.service.resetMatch('match-1', RESET, { userId: ORGANISER })).rejects.toThrow(
      'the write of match_events: no code',
    );

    expect(s.frozen.tellClosedByReset.mock.calls).toEqual([[CLOSED]]);
  });

  it('a reset the un-completion owner refuses closes nothing: the hits stay', async () => {
    const s = setup('completed');
    s.completion.onMatchUncompleted.mockRejectedValue(new BadRequestException('a later bout'));

    await expect(s.service.resetMatch('match-1', RESET, { userId: ORGANISER })).rejects.toThrow(
      'a later bout',
    );

    expect(writesTo(s.supabase, 'exchanges')).toEqual([]);
    expect(s.frozen.rejectPendingEditsForMatch).not.toHaveBeenCalled();
    expect(s.frozen.tellClosedByReset).not.toHaveBeenCalled();
  });

  // Read as "not completed", a blip let the reset of a completed bout go on without its
  // un-completion: the bout was wiped and the bracket kept naming its old winner.
  it("a blip on the read of the bout's status stops the reset before any write", async () => {
    quietFailedCalls();
    const s = setup('completed');
    const real = s.supabase.service.from;
    s.supabase.service.from = vi.fn((table: string) => {
      const chain = real(table);
      if (table !== 'matches') return chain;
      const { select } = chain;
      chain.select = vi.fn((columns: string) =>
        columns === 'status'
          ? supabaseChain({
              data: null,
              error: FETCH_FAILED,
            })
          : select(columns),
      ) as never;
      return chain;
    }) as never;

    await expect(s.service.resetMatch('match-1', RESET, { userId: ORGANISER })).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );

    expect(s.completion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(s.supabase.writes).toEqual([]);
    expect(s.frozen.rejectPendingEditsForMatch).not.toHaveBeenCalled();
  });
});
