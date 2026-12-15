import { BadRequestException, type Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { captureApiException } from '../../common/observability/sentry';
import { MatchCompletionService } from './match-completion.service';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';
import { oneRoundAfter, poolRoundsOf } from './ranking-after.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The auto-populate after a SWISS bout, through the real `PhasesService` (rulings 1176, 1177).
 *
 * A Swiss phase of 5 rounds, its bracket generated in the morning. The auto-populate is asked after
 * every bout. Bout 1 of round 1 answered a 400 ("the Swiss phase is not finished"), read as a
 * failure: every admin of the club was told "the bracket could not be filled", and the 24-hour
 * de-duplication then hid a real failure of that day. The last bout failed too: the round is closed
 * by the Swiss advance, which ran after the populate.
 */
const T = 't-1';
const BRACKET = (seedingStrategy: string): SupabaseRow => ({
  id: 'bracket-1',
  type: 'single_elim',
  config_json: { bracketSize: 2, seedingStrategy },
  tournament_id: T,
  tournaments: {
    ruleset_code: 'TF_v1',
    ruleset_version: '1.1.0',
    entrant_kind: 'individual',
    event_id: 'event-1',
    events: { organization_id: 'org-1' },
  },
});
const FINAL: SupabaseRow = {
  id: 'slot-1',
  phase_id: 'bracket-1',
  round: 1,
  position: 1,
  source_a_ref: 'seed 1',
  source_b_ref: 'seed 2',
};
const ROWS = ['reg-ada', 'reg-ben'].map((entrantId, i) => ({ rank: i + 1, entrantId }));
const POOLS_DONE = [{ poolId: 'pool-1', ids: [] }];

interface Story {
  strategy?: string;
  roundsCompleted?: number;
  hasSwiss?: boolean;
  /** Three stages: the Pools before the Swiss phase are fought. */
  pools?: boolean;
  type?: 'swiss' | 'pool';
}

function world({
  strategy = 'by-swiss-rank',
  roundsCompleted = 0,
  hasSwiss = true,
  pools,
  type = 'swiss',
}: Story) {
  const supabase = database(strategy, pools === true, type);
  const standings = {
    phaseId: hasSwiss ? 'swiss-1' : null,
    roundsCompleted,
    roundCount: 5,
    finalized: null,
    rows: ROWS,
  };
  const phases = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn() } as never,
    undefined,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    poolRoundsOf(oneRoundAfter([], POOLS_DONE)) as never,
    { getSwissStandings: vi.fn(async () => ({ ...standings })) } as never,
  );
  return { supabase, phases, ...completionOver(supabase, phases, standings) };
}

function database(strategy: string, pools: boolean, type: 'swiss' | 'pool') {
  return mockSupabase(
    ...withStampedRules({
      phases: {
        rows: [
          BRACKET(strategy),
          ...(pools ? [{ id: 'pools-1', type: 'pool', tournament_id: T }] : []),
        ],
      },
      tournaments: { rows: [{ id: T, ...(BRACKET(strategy)['tournaments'] as object) }] },
      bracket_slots: { rows: [FINAL] },
      matches: { rows: [{ id: 'm-1', phases: { type, tournament_id: T } }] },
      registrations: { rows: [] },
      audit_log: { rows: [] },
    }),
  );
}

function completionOver(
  supabase: ReturnType<typeof database>,
  phases: PhasesService,
  standings: { roundsCompleted: number },
) {
  // The Swiss advance closes the round the bout was the last of.
  const swissAdvance = {
    onMatchCompleted: vi.fn(async () => {
      if (standings.roundsCompleted === 4) standings.roundsCompleted = 5;
      return true;
    }),
  };
  const notifications = { sendImmediate: vi.fn(() => Promise.resolve()) };
  const completion = new MatchCompletionService(
    supabase as never,
    { assertResultMutationAllowed: vi.fn() } as never,
    undefined,
    phases,
    swissAdvance as never,
    undefined,
    notifications as never,
  );
  const lines: string[] = [];
  const logger = (completion as unknown as { logger: Logger }).logger;
  logger.error = (line: unknown) => void lines.push(String(line));
  return { completion, notifications, lines };
}

const complete = async (t: ReturnType<typeof world>) => {
  await t.completion.onMatchCompleted('m-1');
  // The notice is not waited for (hard rule 3).
  await new Promise((resolve) => setImmediate(resolve));
};

beforeEach(() => vi.mocked(captureApiException).mockClear());

describe('the auto-populate after a Swiss bout', () => {
  it.each([
    ['bout 1 of a Swiss phase of 5 rounds', {}],
    ['a Swiss-only Tournament, its bracket seeded by Pool rank', { strategy: 'by-pool-rank' }],
    [
      'the last Pool bout, before the Swiss phase is there',
      { pools: true, hasSwiss: false, type: 'pool' as const },
    ],
    ['a Swiss bout of three stages', { pools: true }],
  ])('%s: the bracket waits, and nobody is told', async (_, story) => {
    const t = world(story);

    await complete(t);

    expect(t.lines).toEqual([]);
    expect(captureApiException).not.toHaveBeenCalled();
    expect(t.notifications.sendImmediate).not.toHaveBeenCalled();
    expect(writesTo(t.supabase, 'bracket_slots')).toEqual([]);
    await expect(
      t.phases.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' }),
    ).resolves.toMatchObject({ skipped: 'swiss_not_finished', moved: false });
  });

  it('the last bout fills the bracket', async () => {
    const t = world({ roundsCompleted: 4 });

    await complete(t);

    expect(t.lines).toEqual([]);
    expect(writesTo(t.supabase, 'bracket_slots').map((write) => write.row)).toEqual([
      expect.objectContaining({ registration_a_id: 'reg-ada', registration_b_id: 'reg-ben' }),
    ]);
  });

  it('by Pool rank with no Pools, the Swiss phase over: a refusal the organisers are told', async () => {
    const t = world({ strategy: 'by-pool-rank', roundsCompleted: 5 });

    await complete(t);

    expect(t.lines[0]).toBe('Auto-populate after bout m-1 failed: BadRequestException');
    expect(captureApiException).not.toHaveBeenCalled();
  });

  // Each 400 names its refusal in its `code`, so the bracket page says it in the reader's language.
  // A Swiss phase not over sends its rounds too: the page says "2 of 5 rounds are complete".
  it.each([
    [
      'by-swiss-rank',
      true,
      'needs the Swiss phase to be finished',
      { code: 'swiss_not_finished', roundsCompleted: 2, roundCount: 5 },
    ],
    [
      'by-swiss-rank',
      false,
      'needs a Swiss phase on this tournament',
      { code: 'swiss_phase_missing' },
    ],
    [
      'by-pool-rank',
      true,
      '"by-pool-rank" requires a pool phase',
      { code: 'pool_rank_needs_pools' },
    ],
  ] as const)(
    "an organiser's click (%s, a Swiss phase: %s) keeps its 400 and names its code",
    async (strategy, hasSwiss, words, named) => {
      const { phases } = world({ strategy, hasSwiss, roundsCompleted: 2 });

      const click = phases.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });

      await expect(click).rejects.toBeInstanceOf(BadRequestException);
      await expect(click).rejects.toThrow(words);
      const refusal = (await click.catch((err: unknown) => err)) as BadRequestException;
      expect(refusal.getResponse()).toEqual({ message: expect.stringContaining(words), ...named });
    },
  );
});
