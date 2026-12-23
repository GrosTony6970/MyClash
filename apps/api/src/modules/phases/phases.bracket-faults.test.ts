import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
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
import { TournamentPlacementService } from '../tournament-placement/tournament-placement.service';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';

/**
 * Ruling 1162: a bracket's build, edit, delete and read dropped the error of nine calls. A
 * failed read then looked like "nothing there" (no bout completed, no reset slot, no bout to
 * count), and a failed write looked done. Each case fails one call as PostgREST answers it
 * (`{ data: null, error }`, resolved).
 *
 * One read stays best-effort, logged in our words: the pistes' names only paint the bracket. The
 * bouts, the fighters' names (the final ranking skips a nameless side) and the kind are strict.
 */

const T = 'tournament-1';
/** A statement timeout, as PostgREST answers it. */
const TIMEOUT: ChainResult = {
  data: null,
  error: { code: '57014', message: 'canceling statement due to statement timeout' },
};
/** A fetch that failed: supabase-js answers it with no code. */
const NO_ANSWER: ChainResult = { data: null, error: { message: 'fetch failed' } };
const NONE: ChainResult = { data: null, error: null };
const NO_ROWS: ChainResult = { data: [], error: null };
/** The count of the fought bouts, counted by the database: none. */
const NONE_FOUGHT: ChainResult = { data: null, error: null, count: 0 };

const TOURNAMENT = {
  id: T,
  entrant_kind: 'individual',
  event_id: 'event-1',
  weapon: 'longsword',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  events: { organization_id: 'org-1' },
};

function makeService(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({ tournaments: { rows: [TOURNAMENT] }, audit_log: { rows: [] }, ...seed }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { service, supabase };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('generateBracket — a failed write of the bronze slot id is a fault', () => {
  it('is met after the bouts are made: the bracket is whole but for the stamp', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: [NONE, { data: { id: 'phase-new' }, error: null }, NO_ANSWER, NONE],
      registrations: {
        rows: [1, 2, 3, 4].map((n) => ({ id: `r${n}`, tournament_id: T, status: 'registered' })),
      },
      bracket_slots: {
        data: [
          { id: 's-1', phase_id: 'phase-new', round: 1, position: 1, source_b_type: 'seed' },
          { id: 's-2', phase_id: 'phase-new', round: 1, position: 2, source_b_type: 'seed' },
          { id: 's-3', phase_id: 'phase-new', round: 2, position: 1, source_b_type: 'winner_of' },
          {
            id: 's-bronze',
            phase_id: 'phase-new',
            round: 2,
            position: 2,
            source_a_type: 'loser_of',
            source_b_type: 'loser_of',
          },
        ],
        error: null,
      },
      matches: { rows: [] },
    });

    await expect(service.generateBracket(T, {})).rejects.toThrow(
      new OwnWordsError('the write of phases: no code'),
    );
    expect(writesTo(supabase, 'matches').map((write) => write.op)).toEqual(['insert']);
  });
});

/** The bracket phase as `getPhaseWithOrg` and the config read see it. */
const doubleElim = (config: Record<string, unknown>): SupabaseRow => ({
  id: 'phase-1',
  type: 'double_elim',
  tournament_id: T,
  tournaments: TOURNAMENT,
  config_json: config,
});
const RESET_OFF = { bracketSize: 8, fighterCount: 8, wbRounds: 3, lbRounds: 4 };

describe('editBracketConfig — a failed database call stops the edit', () => {
  it('a failed "has a bout completed" read is a fault, and the config is not written', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: { rows: [doubleElim(RESET_OFF)] },
      matches: TIMEOUT,
      bracket_slots: { rows: [] },
    });

    await expect(
      service.editBracketConfig('phase-1', 'actor-1', { grandFinalReset: true }),
    ).rejects.toThrow(new OwnWordsError('the read of matches: query_canceled (57014)'));
    expect(supabase.writes).toEqual([]);
  });

  it.each([
    {
      call: 'the read of the reset slot',
      turnOn: true,
      slots: [NO_ANSWER, NO_ROWS],
      what: 'the read of bracket_slots: no code',
    },
    {
      call: 'the insert of the reset slot',
      turnOn: true,
      slots: [NO_ROWS, NO_ANSWER, NO_ROWS],
      what: 'the write of bracket_slots: no code',
    },
    {
      call: 'the delete of the reset slot',
      turnOn: false,
      slots: [NO_ANSWER, NO_ROWS],
      what: 'the write of bracket_slots: no code',
    },
  ])('a failed call on the reset slot is a fault ($call)', async ({ turnOn, slots, what }) => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: { rows: [doubleElim({ ...RESET_OFF, grandFinalReset: !turnOn })] },
      matches: { rows: [] },
      bracket_slots: slots,
    });

    await expect(
      service.editBracketConfig('phase-1', 'actor-1', { grandFinalReset: turnOn }),
    ).rejects.toThrow(new OwnWordsError(what));
    // The flag is not written: it would claim a reset slot that is not there (or is).
    expect(writesTo(supabase, 'phases')).toEqual([]);
  });
});

describe('the bout count of a bracket delete is read before the delete', () => {
  it('deleteBracketPhase: a failed read of the bouts deletes nothing', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: { rows: [doubleElim(RESET_OFF)] },
      // Nothing fought; then the bouts to count cannot be read.
      matches: [NONE_FOUGHT, NO_ANSWER, NO_ROWS],
    });

    await expect(service.deleteBracketPhase('phase-1', 'actor-1')).rejects.toThrow(
      new OwnWordsError('the read of matches: no code'),
    );
    expect(supabase.writes).toEqual([]);
  });

  // An answer with no count is not "none fought": the delete stands on it.
  it('deleteBracketPhase: a count that did not come back deletes nothing', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: { rows: [doubleElim(RESET_OFF)] },
      matches: [{ data: null, error: null }, NO_ROWS],
    });

    await expect(service.deleteBracketPhase('phase-1', 'actor-1')).rejects.toThrow(
      new OwnWordsError('the read of matches: no code'),
    );
    expect(supabase.writes).toEqual([]);
  });

  it('generateBracket with force: a failed read of the old bouts keeps the old bracket', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      phases: { rows: [{ id: 'old-bracket', tournament_id: T, type: 'single_elim' }] },
      registrations: {
        rows: [1, 2, 3, 4].map((n) => ({ id: `r${n}`, tournament_id: T, status: 'registered' })),
      },
      // Nothing fought; then the bouts to count cannot be read.
      matches: [NONE_FOUGHT, TIMEOUT, NO_ROWS],
    });

    await expect(service.generateBracket(T, {}, true)).rejects.toThrow(
      new OwnWordsError('the read of matches: query_canceled (57014)'),
    );
    expect(supabase.writes).toEqual([]);
  });
});

describe('getTournamentBracket — strict for what it decides with, best-effort for piste names', () => {
  const BOUT: SupabaseRow = {
    id: 'm-1',
    bracket_slot_id: 's-1',
    status: 'completed',
    red_score: 5,
    blue_score: 3,
    winner_registration_id: 'reg-1',
    winner_team_id: null,
    lice_id: 'lice-1',
    scheduled_at: null,
    // Its copy, of one round (slice 6, B10b).
    match_rules: { ruleset_config: {} },
  };
  const seed = (over: Record<string, TableSeed> = {}): Record<string, TableSeed> => ({
    phases: {
      rows: [
        {
          id: 'phase-1',
          tournament_id: T,
          type: 'single_elim',
          config_json: { bracketSize: 2, fighterCount: 2, rounds: 1 },
        },
      ],
    },
    bracket_slots: {
      rows: [
        {
          id: 's-1',
          phase_id: 'phase-1',
          round: 1,
          position: 1,
          source_a_type: 'seed',
          source_a_ref: 'seed 1',
          source_b_type: 'seed',
          source_b_ref: 'seed 2',
          registration_a_id: 'reg-1',
          registration_b_id: 'reg-2',
          team_a: null,
          team_b: null,
        },
      ],
    },
    matches: { rows: [BOUT] },
    registrations: {
      rows: [
        { id: 'reg-1', persons: { given_name: 'Ada', family_name: 'Liddell', clubs: null } },
        { id: 'reg-2', persons: { given_name: 'Ben', family_name: 'Morel', clubs: null } },
      ],
    },
    lices: { rows: [{ id: 'lice-1', event_id: 'event-1', name: 'Piste A' }] },
    referee_assignments: { rows: [] },
    ...over,
  });

  it('names both fighters and the piste when every read answers', async () => {
    const { service } = makeService(seed());

    const bracket = await service.getTournamentBracket(T);

    expect(bracket?.slots[0]).toMatchObject({
      redFighterName: 'Ada Liddell',
      blueFighterName: 'Ben Morel',
      liceName: 'Piste A',
      matchId: 'm-1',
      winnerRegistrationId: 'reg-1',
    });
  });

  it('a failed read of the bouts is a fault, not "no bout played"', async () => {
    quietFailedCalls();
    const { service } = makeService(seed({ matches: TIMEOUT }));

    await expect(service.getTournamentBracket(T)).rejects.toThrow(
      new OwnWordsError('the read of matches: query_canceled (57014)'),
    );
  });

  it('a failed read of the Tournament is a fault: its kind decides the seeding drift', async () => {
    quietFailedCalls();
    const { service } = makeService(seed({ tournaments: NO_ANSWER }));

    await expect(service.getTournamentBracket(T)).rejects.toThrow(
      new OwnWordsError('the read of tournaments: no code'),
    );
  });

  // Not a display read: the final ranking skips a side with no name, so a nameless bracket
  // ranks nobody (review T13e, I1).
  it('a failed read of the fighters is a fault, not a bracket of nameless sides', async () => {
    quietFailedCalls();
    const { service } = makeService(seed({ registrations: TIMEOUT }));

    await expect(service.getTournamentBracket(T)).rejects.toThrow(
      new OwnWordsError('the read of registrations: query_canceled (57014)'),
    );
  });

  it('a failed read of the fighters is a fault for the placements, never an empty ranking', async () => {
    quietFailedCalls();
    const placements = (over: Record<string, TableSeed>) => {
      const { service, supabase } = makeService(seed(over));
      // No Pools: the ranking over the pool rounds is empty.
      const rounds = {
        rankingAfter: vi.fn(() =>
          Promise.resolve({ format: DEFAULT_FORMAT, phases: [], rows: [], roundOver: false }),
        ),
      };
      // The bracket is the last part, and over: the final has its winner.
      const progress = {
        lastPartOver: vi.fn().mockResolvedValue({
          over: true,
          lastPart: { kind: 'bracket' },
          livePhaseId: null,
        }),
      };
      return new TournamentPlacementService(
        supabase as never,
        service,
        rounds as never,
        progress as never,
      );
    };

    // The fixture ranks: Ada won the final.
    await expect(placements({}).getTournamentPlacements(T)).resolves.toMatchObject({
      decided: true,
      ordered: [
        { entrantId: 'reg-1', place: 1 },
        { entrantId: 'reg-2', place: 2 },
      ],
    });
    await expect(placements({ registrations: TIMEOUT }).getTournamentPlacements(T)).rejects.toThrow(
      new OwnWordsError('the read of registrations: query_canceled (57014)'),
    );
  });

  it('a failed read of the pistes shows the bracket without piste names, logged', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = makeService(seed({ lices: TIMEOUT }));

    const bracket = await service.getTournamentBracket(T);

    expect(bracket?.slots[0]).toMatchObject({
      redFighterName: 'Ada Liddell',
      blueFighterName: 'Ben Morel',
      liceName: null,
      winnerRegistrationId: 'reg-1',
    });
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      'the read of lices failed, the bracket is shown without piste names: query_canceled (57014)',
    ]);
  });
});
