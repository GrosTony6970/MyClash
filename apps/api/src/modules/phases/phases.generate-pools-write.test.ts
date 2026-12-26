import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST, LOST_AT_COMMIT, lostOf } from '../../common/testing/failing-call';
import { generatePoolsDouble } from '../../common/testing/generate-pools-double';
import { lastFunctionParams, lastFunctionSource } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { rulesOf, withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';

// A lost answer is asked for again after a few seconds: no test sleeps.
vi.mock('../../common/pause', () => ({ pause: vi.fn(async () => undefined) }));

/**
 * What Generate Pools sends to `generate_pools` (0348, 0352, ruling 1083), and what it does with each answer.
 *
 * Marie generates the Pools of Anna, Ben and Carla again. Léa asked to void a hit of Anna's bout, and
 * her request waits: it goes with the bout. So it is read before the write, and recorded and told only
 * once the write is done. A redraw that was refused, or that failed before it, touches no request and tells
 * nobody.
 *
 * The answer can be lost while the Pools are saved (ruling 1088). The same call is sent again, with the same
 * id for the new phase: the function answers `done` with the Pools that stand, and Léa is told.
 */
const T = 't-longsword';
const MARIE = 'a0000000-0000-4000-8000-000000000001';
const LEAS = [{ id: 'request-of-lea' }];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

beforeEach(quietFailedCalls);

const bout = (id: string, status: string): SupabaseRow => ({ id, phase_id: 'phase-old', status });

interface World {
  /** What the write answers in place of `done`: once, or the first tries in order. */
  refusal?: ChainResult | ChainResult[];
  bouts?: SupabaseRow[];
  /** Round 1 stands already. */
  stands?: boolean;
}

/** Longsword of Event 1: Anna, Ben and Carla registered, one piste, no programme. */
const LONGSWORD: Record<string, TableSeed> = {
  tournaments: {
    rows: [
      {
        id: T,
        weapon: null,
        event_id: 'event-1',
        entrant_kind: 'individual',
        events: { organization_id: 'org-1' },
      },
    ],
  },
  lices: { rows: [{ id: 'lice-1', event_id: 'event-1' }] },
  registrations: {
    rows: ['anna', 'ben', 'carla'].map((id, i) => ({
      id,
      tournament_id: T,
      status: 'registered',
      seed: i + 1,
      bib_number: null,
      persons: { club_id: null, hema_ratings_id: null, global_persons: null },
    })),
  },
  event_programme_blocks: { rows: [] },
};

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
  const generated = generatePoolsDouble('individual', ...[refusal ?? []].flat());
  const [tables, stamp] = withStampedRules({
    ...LONGSWORD,
    phases: { rows: stands ? [{ id: 'phase-old', tournament_id: T, type: 'pool' }] : [] },
    matches: { rows: bouts, maxRows: 1000 },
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
  const press = (force = true, discardScoredResults?: number) => {
    const dto = { poolCount: 1, liceId: 'lice-1', discardScoredResults };
    return service.generatePools(T, dto, force, MARIE);
  };
  return { press, service, generated, supabase, frozen, steps };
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

describe('Generate Pools: the one call it sends (0348)', () => {
  it('sends the phase it replaces, the count, the rules, the piste, the settings and every Pool', async () => {
    const w = world();

    const answer = await w.press();

    expect(w.generated.calls).toEqual([
      {
        p_tournament: T,
        p_replaces: 'phase-old',
        p_discard: 0,
        p_match_rules: rulesOf(T),
        p_lice: 'lice-1',
        p_config: { poolCount: 1, costReport: expect.any(Object) },
        p_pools: [
          {
            name: 'Pool 1',
            sortOrder: 0,
            members: ['anna', 'ben', 'carla'],
            bouts: [
              { label: 'L1-P1-M1', red: 'ben', blue: 'carla' },
              { label: 'L1-P1-M2', red: 'anna', blue: 'carla' },
              { label: 'L1-P1-M3', red: 'anna', blue: 'ben' },
            ],
          },
        ],
        p_phase: expect.stringMatching(UUID),
        p_actor: MARIE,
      },
    ]);
    expect(answer).toEqual({
      phaseId: w.generated.calls[0]!.p_phase,
      poolCount: 1,
      pools: [{ id: 'pool-new-1', name: 'Pool 1', matchCount: 3 }],
      totalMatches: 3,
      costReport: w.generated.calls[0]!.p_config['costReport'],
      overBlock: null,
    });
    // No row is written beside the call: a second write could fail alone.
    expect(w.supabase.writes).toEqual([]);
  });

  // JSON drops an undefined key, and PostgREST then finds no function of these names.
  it('nobody named: the actor is null, never left out', async () => {
    const w = world({ stands: false });

    await w.service.generatePools(T, { poolCount: 1 });

    expect(w.generated.calls[0]).toHaveProperty('p_actor', null);
  });

  it("the call's names are the function's, and each Pool's keys are the ones it reads", async () => {
    const w = world({ stands: false });
    await w.press(false);

    const [sent] = w.generated.calls;
    expect(sent?.p_replaces).toBeNull();
    expect(Object.keys(sent!)).toEqual(lastFunctionParams('generate_pools'));
    // The function reads a Pool as `w` and a bout as `b.bout`: `w ->> 'name'`.
    const source = lastFunctionSource('generate_pools');
    const read = (pattern: RegExp) => new Set([...source.matchAll(pattern)].map((hit) => hit[1]));
    const [first] = sent!.p_pools;
    expect(read(/\bw ->>? '(\w+)'/gu)).toEqual(new Set(Object.keys(first!)));
    expect(read(/\bb\.bout ->>? '(\w+)'/gu)).toEqual(new Set(Object.keys(first!.bouts[0]!)));
  });
});

describe('Generate Pools: the refusals of the write', () => {
  const answered = (data: unknown): ChainResult => ({ data, error: null });
  const failed = (code: string, message = ''): ChainResult => ({
    data: null,
    error: { code, message },
  });
  const TWICE = failed(
    '23505',
    'duplicate key value violates unique constraint "phases_one_pool_phase_per_round"',
  );

  it.each([
    ['another write replaced the Pools first', answered({ answer: 'stale' })],
    ['Postgres ended it in a deadlock', failed('40P01')],
    ['another press made the first Pools', TWICE],
  ])('%s: pools_changed_meanwhile on a forced press', async (_what, refusal) => {
    const w = world({ refusal });

    expect(bodyOf(await thrownBy(w.press()))).toEqual({
      code: 'pools_changed_meanwhile',
      message:
        'Somebody else was changing this Tournament at that moment, so nothing was changed. Look at its Pools, then ask for a new draft.',
    });
    // Asked once: with one order of locks a second try has no ordinary case to serve.
    expect(w.generated.calls).toHaveLength(1);
  });

  it('a first press ended in a deadlock: pools_changed_meanwhile, never "they exist"', async () => {
    const w = world({ refusal: failed('40P01'), stands: false });
    expect(bodyOf(await thrownBy(w.press(false)))['code']).toBe('pools_changed_meanwhile');
  });

  it('two first presses at once: the second is told that Pools exist, as when it reads them', async () => {
    const late = world({ refusal: TWICE, stands: false });
    const read = world();

    const thrown = await thrownBy(late.press(false));
    expect(bodyOf(thrown)).toEqual(bodyOf(await thrownBy(read.press(false))));
    // The Pools page asks to overwrite by this code; Claude says the sentence.
    expect(bodyOf(thrown)).toEqual({
      code: 'pool_phase_exists',
      message:
        'This Tournament already has its Pools, and they were not changed. Look at them on the Pools page of MyClash.',
    });
    expect(read.generated.calls).toEqual([]);
  });

  it('another unique key is a refused request, never "they exist"', async () => {
    const w = world({
      refusal: failed('23505', 'violates "pool_members_pool_team_key"'),
      stands: false,
    });
    expect((await thrownBy(w.press(false)))?.message).toBe('The database refused this request.');
  });

  it('a later round drawn meanwhile: later_round_drawn', async () => {
    const w = world({ refusal: answered({ answer: 'later_round_drawn' }) });
    expect(bodyOf(await thrownBy(w.press()))).toEqual({
      code: 'later_round_drawn',
      message: 'A later pool round is drawn: the Pools of round 1 no longer change.',
    });
  });

  it('a bout started meanwhile: the counted refusal, with the count of the write', async () => {
    const w = world({ refusal: answered({ answer: 'count_changed', fought: 1 }) });
    expect(bodyOf(await thrownBy(w.press()))).toMatchObject({
      code: 'scored_bouts_would_be_discarded',
      phaseId: 'phase-old',
      scoredMatches: 1,
    });
  });

  it('an answer nobody knows is a fault', async () => {
    const w = world({ refusal: answered({ answer: 'perhaps' }) });
    expect((await thrownBy(w.press()))?.message).toBe(
      'generate_pools answered {"answer":"perhaps"}',
    );
  });
});

describe('Generate Pools: the correction requests on the old bouts (rulings 276, 277)', () => {
  it('reads them before the write, and records and tells them once it is done', async () => {
    const w = world({ bouts: [bout('b-1', 'scheduled'), bout('b-2', 'voided')] });

    await w.press();

    expect(w.frozen.pendingEditsOf.mock.calls).toEqual([[['b-1', 'b-2']]]);
    expect(w.frozen.recordDeletedWithBouts.mock.calls).toEqual([[LEAS, MARIE]]);
    expect(w.steps).toEqual([
      ['read', 0],
      ['recorded and told', 1],
    ]);
    // Never closed: closed before the write, Léa was told of a redraw that was then refused.
    expect(w.frozen.rejectPendingEditsForMatch).not.toHaveBeenCalled();
    expect(w.frozen.tellClosedByReset).not.toHaveBeenCalled();
  });

  it.each<[string, ChainResult]>([
    ['is refused', { data: { answer: 'stale' }, error: null }],
    ['is ended by its time limit', { data: null, error: { code: '57014', message: '' } }],
  ])(
    'a redraw that %s is sent once, touches no request and tells nobody',
    async (_what, refusal) => {
      const w = world({ refusal });

      const thrown = await thrownBy(w.press());

      expect(thrown).not.toBeNull();
      expect(w.generated.calls).toHaveLength(1);
      expect(w.steps).toEqual([['read', 0]]);
      expect(w.supabase.writes).toEqual([]);
    },
  );

  // Saved, and the answer lost: she reads the Pools, and Léa is told once.
  it.each([
    ['cut at the commit', LOST_AT_COMMIT],
    ['cut before the answer', LOST],
  ])('an answer lost (%s): the same call again, then what follows, once', async (_, lost) => {
    const w = world({ refusal: lost });

    const answer = await w.press();

    const [first, second, ...more] = w.generated.calls;
    expect(second).toEqual(first);
    expect(more).toEqual([]);
    expect(answer.phaseId).toBe(first!.p_phase);
    expect(answer.pools).toEqual([{ id: 'pool-new-1', name: 'Pool 1', matchCount: 3 }]);
    expect(w.steps).toEqual([
      ['read', 0],
      ['recorded and told', 2],
    ]);
  });

  it('every answer lost: a fault after five tries, and nobody is told', async () => {
    const w = world({ refusal: [LOST, LOST_AT_COMMIT, LOST, LOST_AT_COMMIT, LOST] });

    expect((await thrownBy(w.press()))?.message).toBe(lostOf('the call of generate_pools'));

    expect(new Set(w.generated.calls.map((call) => call.p_phase)).size).toBe(1);
    expect(w.generated.calls).toHaveLength(5);
    expect(w.steps).toEqual([['read', 0]]);
  });

  it('a first press replaces nothing, so it reads no bout and no request', async () => {
    const w = world({ stands: false });

    await w.press(false);

    expect(selectsFor(w.supabase.from, 'matches')).toEqual([]);
    expect(w.frozen.pendingEditsOf).not.toHaveBeenCalled();
  });

  // PostgREST can stop at 1000 rows and says nothing. Counted by its rows, 1120 fought bouts were 1000,
  // and the write, which counts them all, would refuse every yes.
  it('over 1000 bouts: the count and the ids are whole', async () => {
    const id = (i: number) => `b-${String(i).padStart(4, '0')}`;
    const bouts = Array.from({ length: 1120 }, (_, i) => bout(id(i), 'completed'));
    const w = world({ bouts });

    await w.press(true, 1120);

    expect(w.generated.calls[0]?.p_discard).toBe(1120);
    expect(w.frozen.pendingEditsOf.mock.calls[0]![0]).toEqual(bouts.map((one) => one['id']));
  });
});
