import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { draftPools, type DraftPoolsArgs } from './draft-tools';
import {
  assertOrgRole,
  caller,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  id,
  CONFIRMED,
  resetWorld,
  savedDraft,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

function run(over: Partial<DraftPoolsArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', poolCount: 4, ...over };
  return { h, result: draftPools(args, caller, h.deps) };
}

beforeEach(() => resetWorld());

describe('draft_pools saves one draft', () => {
  it('of pool round 1, and names the two drafts of the later rounds (S7)', async () => {
    world.formatJson = { poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }], ranking: 'last-round' };
    const answer = await run().result;
    expect(answer).toMatchObject({
      status: 'ready',
      note:
        'This draft makes pool round 1. The format has later pool rounds: prepare each with ' +
        'draft_pool_round_prepare, even before the round before ends, and draw it with ' +
        'draft_pool_round_draw once that round is over; or do both on the Pools page of MyClash.',
    });
  });

  // S2 part 3, Task 15: round 2 has levels; round 3 has none.
  it('names the later rounds that have Upper and Lower Pools', async () => {
    const tiers = { lower: 8, back: { way: 'places' } };
    world.formatJson = {
      poolRounds: 3,
      cuts: [
        { goOn: 8, by: 'overall', tiers },
        { goOn: 4, by: 'overall', tiers: null },
      ],
      ranking: 'last-round',
    };
    const answer = (await run().result) as { note: string };
    expect(answer.note).toContain('Round 2 has Upper and Lower Pools.');
    expect(answer.note).not.toContain('Round 3');
    world.formatJson = {
      poolRounds: 3,
      ranking: 'last-round',
      cuts: [
        { goOn: 8, by: 'overall', tiers },
        { goOn: 4, by: 'overall', tiers },
      ],
    };
    expect(((await run().result) as { note: string }).note).toContain(
      'Rounds 2 and 3 have Upper and Lower Pools.',
    );
  });

  it('later rounds with no levels: the note names none', async () => {
    world.formatJson = { poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }], ranking: 'last-round' };
    expect(((await run().result) as { note: string }).note).not.toContain('Upper');
  });

  // Ruling 84: Generate Pools refuses a format it cannot read, so the draft does, before the save.
  it("a damaged format: refused in its owner's words, and nothing saved", async () => {
    world.formatJson = { poolRounds: 7 };
    const answer = await run().result;
    expect(answer).toEqual({
      refusal: "This tournament's format cannot be read. Repair it on its Format tab.",
    });
    expectNoRawIds(answer);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it("a format with no Pools: refused in Generate's words, and nothing saved", async () => {
    world.formatJson = { start: 'swiss', poolRounds: 1, cuts: [], ranking: 'last-round' };
    expect(await run().result).toEqual({
      refusal: "This Tournament's format has no Pools: add them to the format first.",
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('one pool round: no note', async () => {
    expect(await run().result).not.toHaveProperty('note');
  });

  it('of one generate_pools action, from Claude, and answers it by name with its confirmation', async () => {
    const { h, result } = run({ schoolSeparation: true, skillBalance: false });
    const answer = await result;
    expect(createDraftFromAction).toHaveBeenCalledTimes(1);
    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'generate_pools',
          tournamentId: TOURNAMENT,
          poolCount: 4,
          enforceSchoolSeparation: true,
          enforceSkillBalance: false,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({
      draft: [{ kind: 'generate_pools', tournament: { name: 'Longsword Open' }, poolCount: 4 }],
      ...CONFIRMED,
      status: 'ready',
    });
    expectNoRawIds(answer);
    // This Tournament's Pool phase only: another Tournament's Pools and this one's bracket are not.
    // Read through the one reader of the Pool phases, every round (0313).
    expect(selectsFor(h.supabase.from, 'phases')).toEqual(['id, round, drawn_at, config_json']);
    expect(filtersFor(h.supabase.from, 'phases', 'eq')).toEqual([
      ['tournament_id', TOURNAMENT],
      ['type', 'pool'],
    ]);
  });

  // Call 25: the saved draft's own answer, the line the assistant page shows. No team id.
  it.each([
    ['names the teams that break a team rule', ['Lyon']],
    ['says the team rules were not checked', null],
    ['holds rules and says no team breaks one', []],
  ])("of a team Tournament %s, from the saved draft's answer", async (_story, teams) => {
    world.entrantKind = 'team';
    createDraftFromAction.mockResolvedValue(savedDraft({ teamsBreakingRules: teams }));
    const { result } = run({ poolCount: 4, teamSpread: 'seed' });
    const answer = await result;
    expect(answer).toStrictEqual({
      draft: [{ kind: 'generate_pools', tournament: { name: 'Longsword Open' }, poolCount: 4 }],
      ...CONFIRMED,
      status: 'ready',
      teamsBreakingRules: teams,
    });
    expectNoRawIds(answer);
  });

  it('of an individual Tournament carries no team rules line', async () => {
    const { result } = run();
    expect(await result).not.toHaveProperty('teamsBreakingRules');
  });

  // Call 44: a team Tournament with no team rule has no line, never `[]` ("no team breaks one").
  it('of a team Tournament with no team rule carries no team rules line', async () => {
    world.entrantKind = 'team';
    createDraftFromAction.mockResolvedValue(savedDraft({}));
    const { result } = run({ poolCount: 4, teamSpread: 'seed' });
    expect(await result).not.toHaveProperty('teamsBreakingRules');
  });

  it('by target size, naming no setting Claude did not give', async () => {
    const { result } = run({ poolCount: undefined, targetSize: 6 });
    await result;
    const [, , actions] = createDraftFromAction.mock.calls[0]!;
    expect(actions).toEqual([{ kind: 'generate_pools', tournamentId: TOURNAMENT, targetSize: 6 }]);
  });
});

describe('draft_pools refuses', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('an Event it cannot find', async () => {
    const { result } = run({ event: 'nope' });
    expect(await result).toEqual({ refusal: 'No Event "nope" that you can see.' });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it("a Tournament the Event does not have, another Event's included", async () => {
    const { result } = run({ tournament: 'sabre-open' });
    expect(await result).toEqual({
      refusal: 'No Tournament "sabre-open" at FAL 2026 that you can see.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a caller who is not an org admin, before the Tournament is read', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: "Only the organisation's admins can make drafts at FAL 2026.",
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags', 'events', 'events']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each(['completed', 'archived'])('an Event that is %s', async (status) => {
    world.eventStatus = status;
    const { result } = run();
    expect(await result).toEqual({ refusal: 'FAL 2026 is over: nothing there can change now.' });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a Tournament that already has Pools', async () => {
    world.phases = [{ id: id(30), tournament_id: TOURNAMENT, type: 'pool' }];
    const { result } = run();
    expect(await result).toEqual({
      refusal: 'The Tournament "longsword-open" already has Pools. Change them in MyClash.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a draft the shape check failed, with its errors and no confirmation', async () => {
    createDraftFromAction.mockResolvedValue(
      savedDraft({
        status: 'failed',
        validationState: {
          ok: false,
          warnings: [],
          errors: [
            'Pool draft requires poolCount or targetSize',
            'Pool draft tournamentId is required',
          ],
        },
      }),
    );
    const { result } = run();
    expect(await result).toEqual({
      refusal:
        'MyClash cannot use this draft: Pool draft requires poolCount or targetSize; Pool draft tournamentId is required.',
    });
  });
});
