import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { draftBracket, type DraftBracketArgs } from './draft-bracket';
import {
  assertOrgRole,
  caller,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  id,
  CONFIRMED,
  PHASE,
  registrationsOf,
  resetWorld,
  savedDraft,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

const READABLE = [
  {
    kind: 'generate_bracket',
    tournament: { name: 'Longsword Open' },
    phaseType: 'single_elim',
    qualifyCount: 16,
  },
];

/** The reads of a draft that names neither a count nor a size, table by table in call order. */
const BASE_READS = [
  'feature_flags', // the maintenance switch
  'events', // the Event by slug, then its organisation
  'events',
  'tournaments', // the Tournament by slug, then whether the caller can read it
  'tournaments',
  'phases', // a bracket already?
  'tournaments', // its format
  'tournaments', // its kind
];

/**
 * What fills the bracket, worked out before the save (`fillNote`): the base's bouts have no status, so none
 * is still to fight (`draft-bracket.fill.test.ts` has the other cases).
 */
const FILL =
  'Once applied, the bracket is empty. The last Pool bout has ended already, so it stays empty ' +
  'until somebody presses "Auto-populate bracket" on the Bracket page of MyClash.';
/** Its reads: the Pool phases, then the bouts of the last round still to fight. */
const FILL_READS = ['phases', 'matches'];
/** With no `phaseType`, the note names the type judged first: the format's ending (m4). */
const JUDGED =
  "With no type given, the bracket is single elimination: the ending of the Tournament's format.";
/** The count of the Registrations still in: its first page, the format beside it, the empty page. */
const COUNT_READS = ['registrations', 'tournaments', 'registrations'];

function run(over: Partial<DraftBracketArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', qualifyCount: 16, ...over };
  return { h, result: draftBracket(args, caller, h.deps) };
}

beforeEach(() => {
  resetWorld();
  // The decoys: another Tournament's bracket, and this Tournament's Pools.
  world.decoys = [
    { id: id(23), tournament_id: id(21), type: 'double_elim' },
    { id: PHASE, tournament_id: TOURNAMENT, type: 'pool' },
  ];
  // Sixteen still in, so a qualify count of 16 passes the count (ruling 1373); a withdrawn one
  // and another Tournament's are not counted.
  world.registrations = [
    ...registrationsOf(16),
    { id: id(200), tournament_id: TOURNAMENT, status: 'withdrawn' },
    { id: id(201), tournament_id: id(21), status: 'registered' },
  ];
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'bracket_plan', readable: READABLE }),
  );
});

describe('draft_bracket saves one draft', () => {
  it('of one generate_bracket action, from Claude, and answers it by name with its confirmation', async () => {
    const { h, result } = run({ phaseType: 'single_elim', bracketSize: 16 });
    const answer = await result;
    expect(createDraftFromAction).toHaveBeenCalledTimes(1);
    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'generate_bracket',
          tournamentId: TOURNAMENT,
          phaseType: 'single_elim',
          qualifyCount: 16,
          bracketSize: 16,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: READABLE, ...CONFIRMED, status: 'ready', note: FILL });
    expectNoRawIds(answer);
    // This Tournament's bracket of either type only: its Pools and another's bracket are not.
    // Then, for the note, its Pool phases (`poolPhasesOf`, its own tests).
    expect(selectsFor(h.supabase.from, 'phases')).toEqual([
      'id',
      'id, round, drawn_at, config_json',
    ]);
    expect(filtersFor(h.supabase.from, 'phases', 'eq')).toEqual([
      ['tournament_id', TOURNAMENT],
      ['tournament_id', TOURNAMENT],
      ['type', 'pool'],
    ]);
    expect(filtersFor(h.supabase.from, 'phases', 'in')).toEqual([
      ['type', ['single_elim', 'double_elim']],
    ]);
  });

  it('naming no setting Claude did not give, the count still read', async () => {
    const { h, result } = run({ qualifyCount: undefined });
    expect(await result).toMatchObject({ note: `${JUDGED} ${FILL}` });
    const [, , actions] = createDraftFromAction.mock.calls[0]!;
    expect(actions).toEqual([{ kind: 'generate_bracket', tournamentId: TOURNAMENT }]);
    // The count is read without a count or a size too (m5): fewer than 2 refuses.
    expect(queriedTables(h.supabase.from)).toEqual([...BASE_READS, ...COUNT_READS, ...FILL_READS]);
  });

  it('with a qualify count: the count of the Registrations still in, read once', async () => {
    const { h, result } = run();
    await result;
    expect(queriedTables(h.supabase.from)).toEqual([...BASE_READS, ...COUNT_READS, ...FILL_READS]);
    expect(selectsFor(h.supabase.from, 'registrations')).toEqual(['id', 'id']);
    expect(filtersFor(h.supabase.from, 'registrations', 'eq')).toEqual([
      ['tournament_id', TOURNAMENT],
      ['tournament_id', TOURNAMENT],
    ]);
    expect(filtersFor(h.supabase.from, 'registrations', 'in')).toEqual([
      ['status', ['registered', 'checked_in']],
      ['status', ['registered', 'checked_in']],
    ]);
  });

  // Ruling 1373 reverses "with a size but no count, Apply asks": the count is read now, and the
  // builder is given it, as Generate gives it the entrants still in.
  it('with a size but no count: the count is read, and the draft is saved', async () => {
    const { h, result } = run({ qualifyCount: undefined, bracketSize: 16 });
    expect(await result).toEqual({
      draft: READABLE,
      ...CONFIRMED,
      status: 'ready',
      note: `${JUDGED} ${FILL}`,
    });
    const [, , actions] = createDraftFromAction.mock.calls[0]!;
    expect(actions).toEqual([
      { kind: 'generate_bracket', tournamentId: TOURNAMENT, bracketSize: 16 },
    ]);
    expect(selectsFor(h.supabase.from, 'registrations')).toEqual(['id', 'id']);
  });

  // Call 25: the saved draft's own answer, the line the assistant page shows. No team id.
  it("of a team Tournament names the teams that break a team rule, from the saved draft's answer", async () => {
    world.entrantKind = 'team';
    world.teams = Array.from({ length: 16 }, (_, i) => ({
      id: id(300 + i),
      tournament_id: TOURNAMENT,
      seed: i + 1,
      created_at: '2026-03-01T08:00:00.000Z',
      out_status: null,
    }));
    createDraftFromAction.mockResolvedValue(
      savedDraft({ draftType: 'bracket_plan', readable: READABLE, teamsBreakingRules: ['Lyon'] }),
    );
    const { result } = run({ phaseType: 'single_elim' });
    const answer = await result;
    expect(answer).toStrictEqual({
      draft: READABLE,
      ...CONFIRMED,
      status: 'ready',
      teamsBreakingRules: ['Lyon'],
      note: FILL,
    });
    expectNoRawIds(answer);
  });
});

describe('draft_bracket refuses', () => {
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

  it.each(['single_elim', 'double_elim'])('a Tournament that has a %s bracket', async (type) => {
    world.phases = [{ id: id(30), tournament_id: TOURNAMENT, type }];
    const { result } = run();
    expect(await result).toEqual({
      refusal: 'The Tournament "longsword-open" already has a bracket. Change it in MyClash.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each([
    [{ qualifyCount: 16, bracketSize: 8 }, 'bracketSize (8) must be ≥ fighterCount (16)'],
    // No count: the builder is given the sixteen still in, as at Apply.
    [{ qualifyCount: undefined, bracketSize: 12 }, 'bracketSize must be a power of 2 (got 12)'],
  ])('a bracket Generate Bracket cannot build: %o', async (shape, words) => {
    const { result } = run(shape);
    const answer = await result;
    expect(answer).toEqual({ refusal: `MyClash cannot build this bracket: ${words}.` });
    expectNoRawIds(answer);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  describe('a bracket above the entrants still in (ruling 1373), at once', () => {
    beforeEach(() => {
      world.registrations = registrationsOf(6);
    });

    it('qualify 8 with six in: in Generate Bracket words, one period, no draft', async () => {
      const { result } = run({ qualifyCount: 8 });
      const answer = await result;
      expect(answer).toEqual({
        refusal:
          'MyClash cannot build this bracket: Only 6 are still in: a bracket cannot qualify 8. ' +
          'Lower the qualify count, or leave it on Auto and pick a bracket size: the places above ' +
          '6 are then byes.',
      });
      expectNoRawIds(answer);
      expect(createDraftFromAction).not.toHaveBeenCalled();
    });

    it('a size of 16 with six in: two byes would meet, no draft', async () => {
      const { result } = run({ qualifyCount: undefined, bracketSize: 16 });
      expect(await result).toEqual({
        refusal:
          'MyClash cannot build this bracket: A bracket of 16 for 6 has a first-round bout ' +
          'between two byes, and the bout after it would wait for ever. Pick a bracket size of 8 ' +
          'or less.',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    });

    // Auto with a size: Generate builds for the six still in, and a bracket of 4 cannot hold them.
    it('Auto, a size of 4 with six in: refused as Apply would, no draft', async () => {
      const { result } = run({ qualifyCount: undefined, bracketSize: 4 });
      expect(await result).toEqual({
        refusal: 'MyClash cannot build this bracket: bracketSize (4) must be ≥ fighterCount (6).',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    });

    it('a team Tournament counts its teams still in', async () => {
      world.entrantKind = 'team';
      world.teams = ['lyon', 'paris', 'nice', 'metz'].map((name, i) => ({
        id: id(310 + i),
        tournament_id: TOURNAMENT,
        seed: i + 1,
        created_at: '2026-03-01T08:00:00.000Z',
        out_status: name === 'lyon' ? 'withdrawn' : null,
      }));
      const { h, result } = run({ qualifyCount: 4 });
      expect(await result).toEqual({
        refusal:
          'MyClash cannot build this bracket: Only 3 are still in: a bracket cannot qualify 4. ' +
          'Lower the qualify count, or leave it on Auto and pick a bracket size: the places above ' +
          '3 are then byes.',
      });
      expect(selectsFor(h.supabase.from, 'teams')).toEqual([
        'id, seed, created_at',
        'id, seed, created_at',
      ]);
      expect(filtersFor(h.supabase.from, 'teams', 'is')).toEqual([
        ['out_status', null],
        ['out_status', null],
      ]);
      expect(createDraftFromAction).not.toHaveBeenCalled();
    });
  });

  // m5: the count still in is read with or without a count or a size, so fewer than 2 refuses
  // before the save, as Generate refuses it.
  describe('fewer than 2 still in, with or without a size: no draft', () => {
    it.each<[string, Partial<DraftBracketArgs>]>([
      ['nothing given', { qualifyCount: undefined }],
      ['a size given', { qualifyCount: undefined, bracketSize: 4 }],
    ])('%s', async (_what, over) => {
      world.registrations = registrationsOf(1);
      const { result } = run(over);
      expect(await result).toEqual({
        refusal:
          'MyClash cannot build this bracket: Need at least 2 fighters to generate a bracket.',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    });

    it('a team Tournament with no team still in', async () => {
      world.entrantKind = 'team';
      world.teams = [];
      const { result } = run({ qualifyCount: undefined, phaseType: 'single_elim' });
      expect(await result).toEqual({
        refusal: 'MyClash cannot build this bracket: Need at least 2 teams to generate a bracket.',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    });
  });

  it('a draft the shape check failed, with its errors and no confirmation', async () => {
    createDraftFromAction.mockResolvedValue(
      savedDraft({
        status: 'failed',
        validationState: {
          ok: false,
          warnings: [],
          errors: ['Bracket draft tournamentId is required'],
        },
      }),
    );
    const { result } = run();
    expect(await result).toEqual({
      refusal: 'MyClash cannot use this draft: Bracket draft tournamentId is required.',
    });
  });
});
