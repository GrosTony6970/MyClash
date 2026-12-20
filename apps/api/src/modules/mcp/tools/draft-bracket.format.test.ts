import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import { draftBracket, type DraftBracketArgs } from './draft-bracket';
import {
  caller,
  createDraftFromAction,
  harness,
  id,
  registrationsOf,
  resetWorld,
  savedDraft,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_bracket` asks every check with the type Generate takes (live bug L1): the one Claude gives,
 * else the format's ending (`bracketTypeOf`). Marie's Longsword Open ends in a double elimination
 * bracket, and twelve are still in. Before, a draft that named no type was judged as a single
 * elimination bracket: saved, then refused by Generate after the yes.
 */
const DOUBLE = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'double_elim',
  poolSize: null,
  bracketSize: null,
};

function run(over: Partial<DraftBracketArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', ...over };
  return { h, result: draftBracket(args, caller, h.deps) };
}

beforeEach(() => {
  resetWorld();
  // Its Pools only: no bracket yet.
  world.decoys = [{ id: id(6), tournament_id: TOURNAMENT, type: 'pool' }];
  world.formatJson = DOUBLE;
  world.registrations = registrationsOf(12);
  createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'bracket_plan', readable: [] }));
});

describe("draft_bracket judges the bracket of the format's ending", () => {
  it('double elimination, twelve in, a size of 16: refused before the save', async () => {
    const { h, result } = run({ bracketSize: 16 });
    const answer = await result;
    expect(answer).toEqual({
      refusal:
        'MyClash cannot build this bracket: bracketSize (16) must be <= fighterCount (12) — double ' +
        'elimination requires a full bracket, because byes in the winners bracket leave the losers ' +
        'bracket unfillable.',
    });
    expectNoRawIds(answer);
    expect(createDraftFromAction).not.toHaveBeenCalled();
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain('format_json');
    expect(filtersFor(h.supabase.from, 'tournaments', 'eq')).toContainEqual(['id', TOURNAMENT]);
  });

  it('double elimination, twelve in, a size of 8: saved, with play-ins', async () => {
    await run({ bracketSize: 8 }).result;
    const [, , actions] = createDraftFromAction.mock.calls[0]!;
    // What Claude gave, and no more: Generate takes the type from the format as the check did.
    expect(actions).toEqual([
      { kind: 'generate_bracket', tournamentId: TOURNAMENT, bracketSize: 8 },
    ]);
  });

  it('a type Claude gives wins over the ending', async () => {
    world.formatJson = { ...DOUBLE, ending: 'single_elim' };
    expect(await run({ bracketSize: 16 }).result).toMatchObject({ status: 'ready' });
    createDraftFromAction.mockClear();
    const answer = await run({ bracketSize: 16, phaseType: 'double_elim' }).result;
    expect(answer).toMatchObject({
      refusal: expect.stringContaining('bracketSize (16) must be <='),
    });
  });

  it("a format MyClash cannot read: refused in its owner's words, with no id", async () => {
    world.formatJson = { poolRounds: 'two' };
    const answer = await run({ bracketSize: 8 }).result;
    expect(answer).toEqual({
      refusal: "This tournament's format cannot be read. Repair it on its Format tab.",
    });
    expectNoRawIds(answer);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
