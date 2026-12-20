import { beforeEach, describe, expect, it } from 'vitest';
import { queriedTables } from '../../../common/testing/supabase-chain';
import { draftBracket, type DraftBracketArgs } from './draft-bracket';
import { draftPools, type DraftPoolsArgs } from './draft-tools';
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
 * The sizes of the format (ruling 1062.11, M5). Marie's Longsword Open has a format that says Pools of
 * 6 and a bracket of 16. When Claude names no number, the drafts start from the format, as the Pools
 * and Bracket pages do; a number Claude gives keeps its meaning. A default that does not fit is left
 * out, and the answer's `note` says why.
 */
const FORMAT = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: 6,
  bracketSize: 16,
};
const args = { event: 'fal-2026', tournament: 'longsword-open' };
const pools = (over: Partial<DraftPoolsArgs> = {}) =>
  draftPools({ ...args, ...over }, caller, harness().deps);
function bracket(over: Partial<DraftBracketArgs> = {}) {
  const h = harness();
  return { h, result: draftBracket({ ...args, ...over }, caller, h.deps) };
}
/** The action the draft saved. */
const saved = () => (createDraftFromAction.mock.calls.at(-1)![2] as object[])[0];

beforeEach(() => {
  resetWorld();
  world.decoys = [];
  world.formatJson = FORMAT;
  createDraftFromAction.mockResolvedValue(savedDraft({ readable: [] }));
});

describe('draft_pools with no number', () => {
  it("takes the format's Pool size", async () => {
    await pools();
    expect(saved()).toEqual({ kind: 'generate_pools', tournamentId: TOURNAMENT, targetSize: 6 });
  });

  it('else Pools of about eight, as the Pools page', async () => {
    world.formatJson = { ...FORMAT, poolSize: null };
    await pools();
    expect(saved()).toMatchObject({ targetSize: 8 });
  });

  it('a number given keeps its meaning: no size is added', async () => {
    await pools({ poolCount: 4 });
    expect(saved()).toEqual({ kind: 'generate_pools', tournamentId: TOURNAMENT, poolCount: 4 });
  });
});

describe("draft_bracket with neither a count nor a size: the format's bracket size", () => {
  it.each<[string, number, object]>([
    ['more still in than the size: the best 16 qualify', 24, { qualifyCount: 16 }],
    ['fewer: a bracket of 16 with byes', 12, { bracketSize: 16 }],
    ['exactly as many: a bracket of 16', 16, { bracketSize: 16 }],
  ])('single elimination, %s', async (_what, count, size) => {
    world.registrations = registrationsOf(count);
    const answer = await bracket().result;
    expect(saved()).toEqual({ kind: 'generate_bracket', tournamentId: TOURNAMENT, ...size });
    expect((answer as { note: string }).note).not.toContain('left out');
  });

  it('single elimination, six still in: left out, as two byes would meet, and the note says why', async () => {
    world.registrations = registrationsOf(6);
    const answer = await bracket().result;
    expect(saved()).toEqual({ kind: 'generate_bracket', tournamentId: TOURNAMENT });
    expect((answer as { note: string }).note).toMatch(
      new RegExp(
        "^With no type given, the bracket is single elimination: the ending of the Tournament's " +
          "format\\. The format's bracket size of 16 is left out: with 6 still in, two byes would meet in its " +
          'first round\\. The bracket is made for the 6 still in\\. Once applied',
      ),
    );
    expectNoRawIds(answer);
  });

  it('double elimination: the size alone when MyClash builds it, play-ins and all', async () => {
    world.formatJson = { ...FORMAT, ending: 'double_elim', bracketSize: 8 };
    world.registrations = registrationsOf(12);
    await bracket().result;
    expect(saved()).toEqual({ kind: 'generate_bracket', tournamentId: TOURNAMENT, bracketSize: 8 });
  });

  it('double elimination, six still in: a bracket of 8 cannot be built, so it is left out', async () => {
    world.formatJson = { ...FORMAT, ending: 'double_elim', bracketSize: 8 };
    world.registrations = registrationsOf(6);
    const answer = await bracket().result;
    expect(saved()).toEqual({ kind: 'generate_bracket', tournamentId: TOURNAMENT });
    expect(answer).toMatchObject({
      note: expect.stringContaining(
        "The format's bracket size of 8 is left out: MyClash cannot build it for them (bracketSize " +
          '(8) must be <= fighterCount (6) — double elimination requires a full bracket, because byes ' +
          'in the winners bracket leave the losers bracket unfillable). The bracket is made for the 6 ' +
          'still in.',
      ),
    });
  });

  it('a count or a size Claude gives keeps its meaning', async () => {
    world.registrations = registrationsOf(24);
    await bracket({ qualifyCount: 8 }).result;
    expect(saved()).toEqual({
      kind: 'generate_bracket',
      tournamentId: TOURNAMENT,
      qualifyCount: 8,
    });
    await bracket({ bracketSize: 32 }).result;
    expect(saved()).toEqual({
      kind: 'generate_bracket',
      tournamentId: TOURNAMENT,
      bracketSize: 32,
    });
  });

  it('a format with no bracket size: nothing added, the count still read (m5)', async () => {
    world.formatJson = { ...FORMAT, bracketSize: null };
    world.registrations = registrationsOf(6);
    const { h, result } = bracket();
    await result;
    expect(saved()).toEqual({ kind: 'generate_bracket', tournamentId: TOURNAMENT });
    expect(queriedTables(h.supabase.from)).toContain('registrations');
  });

  it.each<[string, number | null]>([
    ['a format size of 2', 2],
    ['a format size of 16', 16],
    ['no format size', null],
  ])('%s with one still in: refused before the save (m5)', async (_what, bracketSize) => {
    world.formatJson = { ...FORMAT, bracketSize };
    world.registrations = registrationsOf(1);
    expect(await bracket().result).toEqual({
      refusal: 'MyClash cannot build this bracket: Need at least 2 fighters to generate a bracket.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a team Tournament counts its teams still in', async () => {
    world.entrantKind = 'team';
    world.teams = Array.from({ length: 6 }, (_, i) => ({
      id: id(310 + i),
      tournament_id: TOURNAMENT,
      seed: i + 1,
      created_at: '2026-03-01T08:00:00.000Z',
      out_status: i === 5 ? 'withdrawn' : null,
    }));
    world.formatJson = { ...FORMAT, bracketSize: 4 };
    await bracket().result;
    expect(saved()).toEqual({
      kind: 'generate_bracket',
      tournamentId: TOURNAMENT,
      qualifyCount: 4,
    });
  });

  // The bracket counts what goes on after the last pool round (`countBracketEntrants`).
  it.each<[string, object, object]>([
    [
      'two pool rounds, 8 go on: a bracket of 16 with byes',
      { poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }] },
      { bracketSize: 16 },
    ],
    [
      'three pool rounds, 24 then 12 go on: the best 4',
      {
        poolRounds: 3,
        cuts: [
          { goOn: 24, by: 'overall' },
          { goOn: 12, by: 'overall' },
        ],
        bracketSize: 4,
      },
      { qualifyCount: 4 },
    ],
  ])('%s', async (_what, rounds, size) => {
    world.formatJson = { ...FORMAT, ...rounds };
    world.registrations = registrationsOf(40);
    await bracket().result;
    expect(saved()).toEqual({ kind: 'generate_bracket', tournamentId: TOURNAMENT, ...size });
  });
});
