import { ConflictException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST, lostOf } from '../../common/testing/failing-call';
import { generateBracketDouble, REPLACED } from '../../common/testing/generate-bracket-double';
import { lastFunctionParams, lastFunctionSource } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { rulesOf, withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';

/**
 * What Generate Bracket sends to `generate_bracket` (0351, ruling 1087), and what it does with each answer.
 *
 * Marie generates the bracket of Anna, Ben and Carla again. Léa asked to void a hit of Anna's bout, and
 * her request waits: it goes with the bout. So it is read before the write, and recorded and told only
 * once the write is done. A redraw that was refused, or that failed before it, touches no request, tells
 * nobody, and leaves no line in the audit trail.
 */
const T = 't-longsword';
const MARIE = 'a0000000-0000-4000-8000-000000000001';
const LEAS = [{ id: 'request-of-lea' }];

beforeEach(() => {
  vi.restoreAllMocks();
  quietFailedCalls();
});

const bout = (id: string, status: string): SupabaseRow => ({ id, phase_id: 'bracket-old', status });
const answered = (data: unknown): ChainResult => ({ data, error: null });
const failed = (code: string, message = ''): ChainResult => ({
  data: null,
  error: { code, message },
});

interface World {
  /** What the write answers in place of `done`. */
  refusal?: ChainResult;
  bouts?: SupabaseRow[];
  /** A bracket stands already. */
  stands?: boolean;
}

/** The guard of the requests; `steps`: each step, and how many times the write had been sent by then. */
function guardOver(sent: () => number) {
  const steps: Array<[string, number]> = [];
  const frozen = {
    pendingEditsOf: vi.fn(async (_ids: readonly string[]) => {
      steps.push(['read', sent()]);
      return LEAS;
    }),
    recordDeletedWithBouts: vi.fn(async (_rows: readonly unknown[], _by?: string) => {
      steps.push(['recorded and told', sent()]);
    }),
    rejectPendingEditsForMatch: vi.fn(),
    tellClosedByReset: vi.fn(),
  };
  return { frozen, steps };
}

function world({ refusal, bouts = [bout('b-1', 'scheduled')], stands = true }: World = {}) {
  const generated = generateBracketDouble(refusal);
  const [tables, stamp] = withStampedRules({
    tournaments: {
      rows: [
        {
          id: T,
          event_id: null,
          entrant_kind: 'individual',
          events: { organization_id: 'org-1' },
        },
      ],
    },
    registrations: {
      rows: ['anna', 'ben', 'carla'].map((id) => ({
        id,
        tournament_id: T,
        status: 'registered',
      })),
    },
    phases: {
      rows: stands
        ? [{ id: 'bracket-old', tournament_id: T, type: 'single_elim', config_json: {} }]
        : [],
    },
    bracket_slots: { rows: [] },
    matches: { rows: bouts, maxRows: 1000 },
    audit_log: { rows: [] },
  });
  const supabase = mockSupabase(tables, { ...stamp, ...generated.answers });
  const { frozen, steps } = guardOver(() => generated.calls.length);
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    frozen as never,
  );
  const press = (force = true, discardScoredResults?: number) =>
    service.generateBracket(T, { bracketSize: 4, discardScoredResults }, force, MARIE);
  return { press, generated, supabase, frozen, steps };
}

const thrownBy = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (cause: unknown) => cause as Error,
  );
const bodyOf = (thrown: Error | null) => {
  expect(thrown).toBeInstanceOf(ConflictException);
  return (thrown as ConflictException).getResponse() as Record<string, unknown>;
};

describe('Generate Bracket: the one call it sends (0351)', () => {
  it('sends the bracket it replaces, the count, the type, the rules, the settings and every slot', async () => {
    const w = world();

    await w.press();

    const place = (round: number, position: number, a: [string, string], b: [string, string]) => ({
      round,
      position,
      sourceAType: a[0],
      sourceARef: a[1],
      sourceBType: b[0],
      sourceBRef: b[1],
      bout: b[0] !== 'bye',
      bronze: a[0] === 'loser_of',
    });
    expect(w.generated.calls).toEqual([
      {
        p_tournament: T,
        p_replaces: 'bracket-old',
        p_discard: 0,
        p_type: 'single_elim',
        p_match_rules: rulesOf(T),
        p_config: {
          bracketSize: 4,
          mainBracketSize: 4,
          fighterCount: 3,
          byeCount: 1,
          byeSeedCount: 1,
          playInMatchCount: 0,
          hasPlayInRound: false,
          rounds: 2,
          autoAdvance: true,
          seedingStrategy: 'snake',
        },
        p_slots: [
          place(1, 1, ['seed', 'seed 1'], ['bye', 'bye']),
          place(1, 2, ['seed', 'seed 2'], ['seed', 'seed 3']),
          place(2, 1, ['winner_of', 'winner of R1P1'], ['winner_of', 'winner of R1P2']),
          place(2, 2, ['loser_of', 'loser of R1P1'], ['loser_of', 'loser of R1P2']),
        ],
      },
    ]);
    // No row of the bracket is written beside the call: a second write could fail alone.
    expect(w.supabase.writes.map((write) => write.table)).toEqual(['audit_log']);
  });

  it("the call's names are the function's, and each slot's keys are the ones it reads", async () => {
    const w = world({ stands: false });
    await w.press(false);

    const [sent] = w.generated.calls;
    expect(sent?.p_replaces).toBeNull();
    expect(Object.keys(sent!)).toEqual(lastFunctionParams('generate_bracket'));
    const source = lastFunctionSource('generate_bracket');
    const read = [...source.matchAll(/\bs\.slot ->>? '(\w+)'/gu)].map((hit) => hit[1]);
    expect(new Set(read)).toEqual(new Set(Object.keys(sent!.p_slots[0]!)));
  });
});

describe('Generate Bracket: the refusals of the write', () => {
  const EXISTS = answered({ answer: 'exists' });

  it.each([
    ['another write replaced the bracket first', answered({ answer: 'stale' })],
    ['another bracket stands', EXISTS],
    ['Postgres ended it in a deadlock', failed('40P01')],
  ])('%s: bracket_changed_meanwhile on a forced press', async (_what, refusal) => {
    const w = world({ refusal });

    expect(bodyOf(await thrownBy(w.press()))).toEqual({
      code: 'bracket_changed_meanwhile',
      message:
        'Somebody else was changing this Tournament at that moment, so nothing was changed. Look at its bracket, then ask for a new draft.',
    });
    // Asked once: with one order of locks a second try has no ordinary case to serve.
    expect(w.generated.calls).toHaveLength(1);
  });

  it('a first press ended in a deadlock: bracket_changed_meanwhile, never "it exists"', async () => {
    const w = world({ refusal: failed('40P01'), stands: false });
    expect(bodyOf(await thrownBy(w.press(false)))['code']).toBe('bracket_changed_meanwhile');
  });

  it('two first presses at once: the second is told that a bracket exists, as when it reads it', async () => {
    const late = world({ refusal: EXISTS, stands: false });
    const read = world();

    const thrown = await thrownBy(late.press(false));
    expect(bodyOf(thrown)).toEqual(bodyOf(await thrownBy(read.press(false))));
    // The Bracket page asks to overwrite by this code; Claude says the sentence.
    expect(bodyOf(thrown)).toEqual({
      code: 'bracket_exists',
      message:
        'This Tournament already has its bracket, and it was not changed. Look at it on the Bracket page of MyClash.',
    });
    expect(read.generated.calls).toEqual([]);
  });

  it('a bout started meanwhile: the counted refusal, with the count of the write', async () => {
    const w = world({ refusal: answered({ answer: 'count_changed', fought: 1 }) });
    expect(bodyOf(await thrownBy(w.press()))).toMatchObject({
      code: 'scored_bouts_would_be_discarded',
      phaseId: 'bracket-old',
      scoredMatches: 1,
    });
  });

  it('a slot that misses a key is our fault: a 500, never a refused request', async () => {
    const w = world({ refusal: failed('P0004', 'a slot of the bracket misses a key') });
    expect((await thrownBy(w.press()))?.message).toContain('the call of generate_bracket');
  });

  it('an answer nobody knows is a fault', async () => {
    const w = world({ refusal: answered({ answer: 'perhaps' }) });
    expect((await thrownBy(w.press()))?.message).toBe(
      'generate_bracket answered {"answer":"perhaps"}',
    );
  });
});

/** The one audit line of a redraw, with the numbers that the write counted under its locks. */
const AUDIT_LINE = {
  actor_user_id: MARIE,
  action: 'phase.bracket_regenerated',
  entity_type: 'phase',
  entity_id: 'bracket-old',
  payload_json: {
    tournamentId: T,
    matchCount: REPLACED.matches,
    playedMatchCount: REPLACED.played,
  },
};
const auditLines = (w: ReturnType<typeof world>) =>
  writesTo(w.supabase, 'audit_log').map((write) => write.row);

describe('Generate Bracket: what follows the write (rulings 276, 277)', () => {
  it('reads the requests before it, then records the redraw and them, and tells who asked', async () => {
    const w = world({ bouts: [bout('b-1', 'scheduled'), bout('b-2', 'voided')] });

    await w.press();

    expect(w.frozen.pendingEditsOf.mock.calls).toEqual([[['b-1', 'b-2']]]);
    expect(w.frozen.recordDeletedWithBouts.mock.calls).toEqual([[LEAS, MARIE]]);
    expect(w.steps).toEqual([
      ['read', 0],
      ['recorded and told', 1],
    ]);
    expect(auditLines(w)).toEqual([AUDIT_LINE]);
    // Never closed: closed before the write, Léa was told of a redraw that was then refused.
    expect(w.frozen.rejectPendingEditsForMatch).not.toHaveBeenCalled();
    expect(w.frozen.tellClosedByReset).not.toHaveBeenCalled();
  });

  it.each<[string, ChainResult]>([
    ['is refused', answered({ answer: 'stale' })],
    ['fails', LOST],
  ])(
    'a redraw that %s touches no request, tells nobody and records nothing',
    async (_, refusal) => {
      const w = world({ refusal });

      const thrown = await thrownBy(w.press());

      expect(thrown).not.toBeNull();
      if (refusal === LOST) expect(thrown?.message).toBe(lostOf('the call of generate_bracket'));
      expect(w.steps).toEqual([['read', 0]]);
      expect(w.supabase.writes).toEqual([]);
    },
  );

  // The bracket is there by then: the page reads it again, and Marie sees it under the message.
  it('a read-back that fails is a fault, with the redraw and the requests recorded once', async () => {
    const w = world();
    failCall(w.supabase.from, { table: 'bracket_slots', verb: 'select' });

    expect((await thrownBy(w.press()))?.message).toBe(lostOf('the read of bracket_slots'));

    expect(w.generated.calls).toHaveLength(1);
    expect(auditLines(w)).toEqual([AUDIT_LINE]);
    expect(w.frozen.recordDeletedWithBouts.mock.calls).toEqual([[LEAS, MARIE]]);
  });

  it('an audit line that cannot be written is logged, and the redraw stands', async () => {
    const w = world();
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    failCall(w.supabase.from, { table: 'audit_log', verb: 'insert' });

    await expect(w.press()).resolves.toBeTruthy();

    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      `The audit line of the bracket replaced for Tournament ${T} was not written: connection_failure (08006)`,
    ]);
    expect(w.frozen.recordDeletedWithBouts).toHaveBeenCalledTimes(1);
  });

  it('a first press replaces nothing: no bout and no request read, no audit line', async () => {
    const w = world({ stands: false });

    await w.press(false);

    expect(selectsFor(w.supabase.from, 'matches')).toEqual([]);
    expect(w.frozen.pendingEditsOf).not.toHaveBeenCalled();
    expect(w.supabase.writes).toEqual([]);
  });
});
