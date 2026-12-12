import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  writesTo,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * Ruling 1162: the seeding of a bracket read and wrote without looking at the error. A failed
 * read then looked like "nothing there": no bout started, no slot, no bout for a slot, no config.
 * Each case below fails one call as PostgREST answers it (`{ data: null, error }`, resolved) and
 * shows the seeding stops before it writes on top of what it could not read.
 *
 * Longsword (t-1) has four fighters and no Pools: a bracket of four, seed 1 meets seed 4 and
 * seed 3 meets seed 2. Slot 1 has its placeholder bout; slot 2 has none.
 */

const T = 't-1';
const TOURNAMENT = {
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  entrant_kind: 'individual',
  event_id: 'event-1',
  events: { organization_id: 'org-1' },
};
/** A fresh row each time: a populate writes its config into the object it read. */
const bracket = (): SupabaseRow => ({
  id: 'bracket-1',
  type: 'single_elim',
  config_json: { bracketSize: 4, seedingStrategy: 'snake' },
  tournament_id: T,
  tournaments: TOURNAMENT,
});
const R1_SLOTS: SupabaseRow[] = [
  {
    id: 'slot-1',
    phase_id: 'bracket-1',
    round: 1,
    position: 1,
    source_a_ref: 'seed 1',
    source_b_ref: 'seed 4',
    registration_a_id: null,
    registration_b_id: null,
  },
  {
    id: 'slot-2',
    phase_id: 'bracket-1',
    round: 1,
    position: 2,
    source_a_ref: 'seed 3',
    source_b_ref: 'seed 2',
    registration_a_id: null,
    registration_b_id: null,
  },
];
const SLOT_1_BOUT: SupabaseRow = {
  id: 'm-1',
  bracket_slot_id: 'slot-1',
  status: 'scheduled',
  started_at: null,
};
const FIGHTERS: SupabaseRow[] = [1, 2, 3, 4].map((seed) => ({
  id: `reg-${seed}`,
  tournament_id: T,
  status: 'registered',
  seed,
  bib_number: seed,
}));

/** A statement timeout, as PostgREST answers it. */
const TIMEOUT: ChainResult = {
  data: null,
  error: { code: '57014', message: 'canceling statement due to statement timeout' },
};
/** A fetch that failed: supabase-js answers it with no code. */
const NO_ANSWER: ChainResult = { data: null, error: { message: 'fetch failed' } };
/** An answer with no row and no error. */
const NONE: ChainResult = { data: null, error: null };

const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };

afterEach(() => {
  vi.restoreAllMocks();
});

function makeService(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({
      tournaments: { rows: [{ id: T, ...TOURNAMENT }] },
      phases: { rows: [bracket()] },
      bracket_slots: { rows: R1_SLOTS },
      matches: { rows: [SLOT_1_BOUT] },
      registrations: { rows: FIGHTERS },
      audit_log: { rows: [] },
      ...seed,
    }),
  );
  // The one place a populate advances its byes (step 10 of `populateBracket`).
  const bracketAdvance = { advanceByeSlots: vi.fn(() => Promise.resolve(false)) };
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    orgs as never,
    bracketAdvance as never,
  );
  return { service, supabase, advanceByeSlots: bracketAdvance.advanceByeSlots };
}

describe('populateBracket — a failed database call stops the seeding (ruling 1162)', () => {
  it('seeds both slots when every call answers (the fixture the cases below break)', async () => {
    const { service, supabase, advanceByeSlots } = makeService({});

    const result = await service.populateBracket(T, {}, 'system', { seats: 'keep-seated' });

    expect(result).toMatchObject({ slotsSeeded: 2, source: 'registration-seed' });
    expect(writesTo(supabase, 'bracket_slots')).toHaveLength(2);
    // The config goes first, then the slots; the byes advance after both.
    expect(supabase.writes.map((write) => write.table).slice(0, 2)).toEqual([
      'phases',
      'bracket_slots',
    ]);
    expect(advanceByeSlots).toHaveBeenCalledWith('bracket-1');
  });

  it('a failed "has a Round-1 bout started" read is a fault, and no slot is written', async () => {
    quietFailedCalls();
    // The started read fails; were it taken as "none started", the reads after it answer.
    const { service, supabase } = makeService({ matches: [TIMEOUT, NONE] });

    await expect(
      service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the read of matches: query_canceled (57014)'));
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
    expect(writesTo(supabase, 'matches')).toEqual([]);
  });

  it('a failed read of the seed slots is a fault, not "no slot to seed"', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ bracket_slots: [NO_ANSWER, NONE] });

    await expect(
      service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the read of bracket_slots: no code'));
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
    expect(writesTo(supabase, 'phases')).toEqual([]);
  });

  it('a failed read of the bracket phase is a fault, even for the auto-hook that skips "no bracket"', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ phases: [NO_ANSWER, NONE] });

    await expect(
      service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the read of phases: no code'));
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
  });

  it('a failed read of the Registrations is a fault, not an empty field', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ registrations: TIMEOUT });

    await expect(
      service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the read of registrations: query_canceled (57014)'));
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
  });

  it("a failed read of a slot's bout is a fault, and no second bout is made", async () => {
    quietFailedCalls();
    // Nothing started; then slot 1's bout cannot be read.
    const { service, supabase } = makeService({
      matches: [{ data: [], error: null }, NO_ANSWER, NONE],
    });

    await expect(
      service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the read of matches: no code'));
    expect(writesTo(supabase, 'matches')).toEqual([]);
  });

  it.each([
    {
      write: 'the update of slot 1 bout',
      // Nothing started; slot 1's bout is there; its update fails.
      matches: [{ data: [], error: null }, { data: SLOT_1_BOUT, error: null }, NO_ANSWER, NONE],
    },
    {
      write: 'the insert of slot 2 bout',
      // Nothing started; slot 1's bout is updated; slot 2 has none, and its insert fails.
      matches: [
        { data: [], error: null },
        { data: SLOT_1_BOUT, error: null },
        NONE,
        NONE,
        NO_ANSWER,
        NONE,
      ],
    },
  ])('a failed write of a bout is a fault ($write)', async ({ matches }) => {
    quietFailedCalls();
    const { service, supabase, advanceByeSlots } = makeService({ matches });

    await expect(
      service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the write of matches: no code'));
    // The draw's config is stored first, so the next populate draws the same bracket.
    expect(writesTo(supabase, 'phases')).toHaveLength(1);
    expect(advanceByeSlots).not.toHaveBeenCalled();
  });

  // Written after the slots, a failed config write left a bracket that looked seeded with its
  // byes never advanced, and the auto-hook after the last Pool bout only logs (review T13e, I2).
  it('a failed write of the seeding config writes no slot and no bout: nothing looks seeded', async () => {
    quietFailedCalls();
    // The bracket phase, the pool phase (none), then the config write fails.
    const { service, supabase, advanceByeSlots } = makeService({
      phases: [{ data: bracket(), error: null }, NONE, NO_ANSWER, NONE],
    });

    await expect(
      service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' }),
    ).rejects.toThrow(new OwnWordsError('the write of phases: no code'));
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
    expect(writesTo(supabase, 'matches')).toEqual([]);
    expect(advanceByeSlots).not.toHaveBeenCalled();
    expect(writesTo(supabase, 'audit_log')).toEqual([]);
  });
});

/** The phase as `getPhaseWithOrg` reads it for a reseed. */
const PHASE_WITH_ORG: ChainResult = {
  data: {
    id: 'bracket-1',
    tournament_id: T,
    type: 'single_elim',
    tournaments: TOURNAMENT,
  },
  error: null,
};

describe('reseedBracketRoundOne — a failed database call stops the reseed (ruling 1162)', () => {
  it('reseeds both slots and stamps the strategy when every call answers', async () => {
    const { service, supabase } = makeService({
      phases: [PHASE_WITH_ORG, { data: bracket(), error: null }, NONE],
    });

    await service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' });

    expect(writesTo(supabase, 'bracket_slots')).toHaveLength(2);
    expect(writesTo(supabase, 'phases').map((write) => write.row)).toEqual([
      { config_json: { bracketSize: 4, seedingStrategy: 'snake' } },
    ]);
  });

  it('a failed "has a Round-1 bout started" read is a fault, and no slot is written', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: [PHASE_WITH_ORG, { data: bracket(), error: null }, NONE],
      matches: [TIMEOUT, NONE],
    });

    await expect(
      service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' }),
    ).rejects.toThrow(new OwnWordsError('the read of matches: query_canceled (57014)'));
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
  });

  it("a failed read of a slot's bout is a fault, and no second bout is made", async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: [PHASE_WITH_ORG, { data: bracket(), error: null }, NONE],
      matches: [{ data: [], error: null }, NO_ANSWER, NONE],
    });

    await expect(
      service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' }),
    ).rejects.toThrow(new OwnWordsError('the read of matches: no code'));
    expect(writesTo(supabase, 'matches')).toEqual([]);
  });

  it.each([
    {
      write: 'the update of slot 1 bout',
      matches: [{ data: [], error: null }, { data: [SLOT_1_BOUT], error: null }, NO_ANSWER, NONE],
    },
    {
      write: 'the insert of a bout for slot 1',
      matches: [{ data: [], error: null }, { data: [], error: null }, NO_ANSWER, NONE],
    },
  ])('a failed write of a bout is a fault ($write)', async ({ matches }) => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: [PHASE_WITH_ORG, { data: bracket(), error: null }, NONE],
      matches,
    });

    await expect(
      service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' }),
    ).rejects.toThrow(new OwnWordsError('the write of matches: no code'));
    expect(writesTo(supabase, 'phases')).toEqual([]);
  });

  it('a failed read of the config is a fault, read before any write: nothing is written', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: [PHASE_WITH_ORG, NO_ANSWER, NONE],
    });

    await expect(
      service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' }),
    ).rejects.toThrow(new OwnWordsError('the read of phases: no code'));
    // No slot or bout rewritten, and no config write to wipe the bracket's shape.
    expect(supabase.writes).toEqual([]);
  });

  it('a failed write of the config is a fault', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: [PHASE_WITH_ORG, { data: bracket(), error: null }, NO_ANSWER, NONE],
    });

    await expect(
      service.reseedBracketRoundOne('bracket-1', 'user-1', { strategy: 'snake' }),
    ).rejects.toThrow(new OwnWordsError('the write of phases: no code'));
    expect(writesTo(supabase, 'audit_log')).toEqual([]);
  });
});
