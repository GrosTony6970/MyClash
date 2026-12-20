/**
 * The draft tools on a team Tournament (merge review of the team track): a draft that Apply
 * would refuse is never saved. Apply reads the Tournament's kind and refuses Pools with no team
 * spread, a team spread on Fighters (`teamDrawOf`), and a double elimination
 * (`assertTeamBracketType`). A club or skill spread on teams Apply DROPS; the tool refuses it. A
 * saved draft that Apply refuses turns failed, closed for good; so the tool refuses first, in
 * Apply's words.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import { draftBracket, type DraftBracketArgs } from './draft-bracket';
import { draftPools, type DraftPoolsArgs } from './draft-tools';
import {
  caller,
  createDraftFromAction,
  harness,
  id,
  registrationsOf,
  resetWorld,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';

const at = { event: 'fal-2026', tournament: 'longsword-open' };

function pools(over: Partial<DraftPoolsArgs> = {}) {
  const h = harness();
  return { h, result: draftPools({ ...at, poolCount: 4, ...over }, caller, h.deps) };
}

function bracket(over: Partial<DraftBracketArgs> = {}) {
  // The helper's decoys hold a bracket of this Tournament: here it has none yet.
  world.decoys = [];
  // Four still in of either kind: the draft counts them before it saves (fewer than 2 refuses).
  world.registrations = registrationsOf(4);
  world.teams = Array.from({ length: 4 }, (_, i) => ({
    id: id(310 + i),
    tournament_id: TOURNAMENT,
    seed: i + 1,
    created_at: '2026-03-01T08:00:00.000Z',
    out_status: null,
  }));
  const h = harness();
  return { h, result: draftBracket({ ...at, ...over }, caller, h.deps) };
}

const savedActions = () => createDraftFromAction.mock.calls[0]![2];

beforeEach(() => {
  resetWorld();
  world.entrantKind = 'team';
});

describe('draft_pools on a team Tournament', () => {
  it('refuses Pools with no team spread, in Apply words, and saves nothing', async () => {
    const { h, result } = pools();
    expect(await result).toEqual({
      refusal:
        'MyClash cannot draft these Pools: A team Tournament spreads its teams by seed, by rating or by random draw.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
    // After the slug and the Tournament gate, the kind is read by the Tournament's id.
    expect(selectsFor(h.supabase.from, 'tournaments')).toEqual([
      'id',
      'status, events!inner(id, status, organization_id, event_kind)',
      'entrant_kind',
    ]);
    expect(filtersFor(h.supabase.from, 'tournaments', 'eq')).toContainEqual(['id', TOURNAMENT]);
  });

  it.each([[{ schoolSeparation: true }], [{ skillBalance: false }]])(
    'refuses a club or skill spread on teams (%o)',
    async (over) => {
      const { result } = pools({ teamSpread: 'seed', ...over });
      expect(await result).toEqual({
        refusal:
          'MyClash cannot draft these Pools: A team Tournament takes no club or skill switch: to spread by rating, use the rating spread.',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    },
  );

  it.each(['random', 'rating'] as const)(
    'saves Pools with the %s spread, which Apply hands to Generate Pools',
    async (teamSpread) => {
      const { result } = pools({ teamSpread });
      await result;
      expect(savedActions()).toEqual([
        { kind: 'generate_pools', tournamentId: TOURNAMENT, poolCount: 4, teamSpread },
      ]);
    },
  );

  it('throws when the kind was not read: never a draft for an individual Tournament', async () => {
    world.entrantKind = null;
    await expect(pools({ teamSpread: 'seed' }).result).rejects.toThrow(/kind was not read/);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});

describe('draft_bracket on a team Tournament', () => {
  it('refuses a double elimination, in Apply words, and saves nothing', async () => {
    const { result } = bracket({ phaseType: 'double_elim' });
    expect(await result).toEqual({
      refusal:
        'MyClash cannot draft this bracket: A team Tournament takes no double elimination and no Swiss phase yet.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each([[{ phaseType: 'single_elim' as const }], [{}]])(
    'saves a single elimination (%o)',
    async (over) => {
      await bracket(over).result;
      expect(createDraftFromAction).toHaveBeenCalledTimes(1);
    },
  );
});

describe('an individual Tournament', () => {
  beforeEach(() => {
    world.entrantKind = 'individual';
  });

  it('refuses a team spread on Fighters, in Apply words', async () => {
    const { result } = pools({ teamSpread: 'seed' });
    expect(await result).toEqual({
      refusal:
        'MyClash cannot draft these Pools: An individual Tournament does not take a team spread.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('still saves its Pools with a club spread, and its double elimination', async () => {
    await pools({ schoolSeparation: true }).result;
    // Its format ends in double elimination: a team's could not (0327).
    world.formatJson = { poolRounds: 1, cuts: [], ranking: 'last-round', ending: 'double_elim' };
    await bracket({ phaseType: 'double_elim' }).result;
    expect(createDraftFromAction).toHaveBeenCalledTimes(2);
  });
});
