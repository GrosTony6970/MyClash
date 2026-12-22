import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import type { CheckedEntrant, DrawCheck } from '../../phases/pool-rounds/round-checks';
import {
  assertOrgRole,
  caller,
  checkDrawRound,
  checkPrepareRound,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  id,
  PHASE,
  resetWorld,
  savedDraft,
  sealedIn,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftPoolRoundDraw, type DraftRoundDrawArgs } from './pool-round-draw-draft';

/**
 * `draft_pool_round_draw` (slice S7; rulings 1049, 1050, 1062). Marie asks Claude to draw round 2 of the
 * Longsword Open. The tool asks the owner what the draw would do, saves ONE draft of the answer, and
 * nobody is drawn before her "yes". The ties' words are `pool-round-ties.test.ts`'s.
 */
const R2 = id(60);
const DRAWN_AT = '2026-12-19T13:00:00.123456+00:00';
const PAGE = { how: 'balanced', keepMetApart: true, keepClubsApart: true };
const phase = (phaseId: string, round: number, over: SupabaseRow = {}): SupabaseRow => ({
  id: phaseId,
  tournament_id: TOURNAMENT,
  type: 'pool',
  round,
  drawn_at: null,
  config_json: {},
  ...over,
});
/** Round 2 as it stands: missing, prepared, or drawn with `draw` as its stored draw. */
const ROUND_1 = phase(PHASE, 1);
const prepared = () => [ROUND_1, phase(R2, 2)];
const drawn = (draw: object = {}) => [
  ROUND_1,
  phase(R2, 2, { drawn_at: DRAWN_AT, config_json: { draw } }),
];
const LEVELS = {
  start: 'pools',
  poolRounds: 2,
  cuts: [{ goOn: 8, by: 'overall', tiers: { lower: 4, back: { way: 'places' } } }],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: 8,
  bracketSize: 8,
};

const entrant = (n: number, name: string, over: Partial<CheckedEntrant> = {}): CheckedEntrant => ({
  entrantId: id(n),
  name,
  club: null,
  nameShared: false,
  ...over,
});
const CHECK: DrawCheck = {
  kind: 'individual',
  upper: [entrant(301, 'Léa Roux'), entrant(302, 'Tom Berger'), entrant(303, 'Ana Costa')],
  lower: [],
  pools: [{ number: 5, name: 'Pool 5', size: 3, tier: null }],
  prepared: true,
  drawnAt: null,
  placedBoutsGone: 0,
  poolsGone: [],
  dutiesGone: 0,
  newBoutsWithoutTime: 0,
  renumbers: false,
};

function run(over: Partial<DraftRoundDrawArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', round: 2, ...over };
  return { h, result: draftPoolRoundDraw(args, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(over: Partial<DraftRoundDrawArgs> = {}) {
  const { h, result } = run(over);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}
/** The request the owner was asked with, at its last call. */
const asked = () => checkDrawRound.mock.calls.at(-1)![2] as object;
/** The action that was saved. */
const saved = () => (createDraftFromAction.mock.calls[0]![2] as object[])[0];

const conflict = (code: string, over: object = {}) =>
  new ConflictException({ code, message: `Phase ${R2}: ${code}`, ...over });

beforeEach(() => {
  resetWorld();
  world.phases = prepared();
  checkDrawRound.mockResolvedValue(CHECK);
});

describe('draft_pool_round_draw saves one draft', () => {
  it('of what the owner answers, drawn as the Pools page draws', async () => {
    const readable = [{ kind: 'draw_pool_round', round: 2 }];
    createDraftFromAction.mockResolvedValue(savedDraft({ readable }));
    const { h, result } = run();
    const answer = await result;

    expect(checkDrawRound.mock.calls).toEqual([[TOURNAMENT, 2, PAGE, caller.userId]]);
    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'draw_pool_round',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          round: 2,
          entrantKind: 'individual',
          ask: PAGE,
          goOn: [
            { entrantId: id(301), name: 'Léa Roux' },
            { entrantId: id(302), name: 'Tom Berger' },
            { entrantId: id(303), name: 'Ana Costa' },
          ],
          goOnLower: [],
          pools: CHECK.pools,
          prepared: true,
          drawnAt: null,
          isPublic: true,
          placedBoutsGone: 0,
          poolsGone: [],
          dutiesGone: 0,
          newBoutsWithoutTime: 0,
          renumbers: false,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({
      draft: readable,
      status: 'ready',
      ...CONFIRMED,
      note: expect.stringMatching(
        /^Each Fighter of the round before who is still in .* only those it moves\. .* off that duty within seconds.* A duty that has already started stays as it is, and the admins are told\.$/,
      ),
    });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    expect(checkPrepareRound).not.toHaveBeenCalled();
    expect(selectsFor(h.supabase.from, 'phases')).toEqual(['id, round, drawn_at, config_json']);
    expect(filtersFor(h.supabase.from, 'phases', 'eq')).toEqual([
      ['tournament_id', TOURNAMENT],
      ['type', 'pool'],
    ]);
  });

  it('with no word of the referees when every bout is new: none has a time', async () => {
    world.phases = [ROUND_1];
    checkDrawRound.mockResolvedValue({ ...CHECK, prepared: false, newBoutsWithoutTime: 3 });
    const answer = await run({ targetSize: 4, lower: { poolCount: 1 } }).result;
    expect(answer).toHaveProperty('note', expect.stringMatching(/^Each Fighter .* it moves\.$/));
    expect(asked()).toEqual({ ...PAGE, targetSize: 4, lower: { poolCount: 1 } });
  });

  it('with a club only for whoever shares a name', async () => {
    const shared = { club: 'Lyon AMHE', nameShared: true };
    const upper = [entrant(301, 'Jean Martin', shared), entrant(302, 'Léa Roux', { club: 'X' })];
    checkDrawRound.mockResolvedValue({ ...CHECK, upper });
    await run().result;
    expect(saved()).toMatchObject({
      goOn: [
        { entrantId: id(301), name: 'Jean Martin', club: 'Lyon AMHE' },
        { entrantId: id(302), name: 'Léa Roux' },
      ],
    });
    expect((saved() as { goOn: object[] }).goOn[1]).not.toHaveProperty('club');
  });

  it('for teams: no club kept apart, and none said', async () => {
    world.entrantKind = 'team';
    const upper = [entrant(301, 'Les Épées', { nameShared: true })];
    checkDrawRound.mockResolvedValue({ ...CHECK, kind: 'team', upper });
    await run().result;
    expect(asked()).toEqual({ ...PAGE, keepClubsApart: false });
    expect(saved()).toMatchObject({ entrantKind: 'team' });
    expect((saved() as { goOn: object[] }).goOn).toEqual([
      { entrantId: id(301), name: 'Les Épées' },
    ]);
  });

  it('that says nobody is told, for a Tournament that is not public', async () => {
    world.tournamentStatus = 'draft';
    const note = expect.stringMatching(/^No Fighter gets a message/);
    expect(await run().result).toMatchObject({ note });
    expect(saved()).toMatchObject({ isPublic: false });
  });
});

describe('a draw again', () => {
  const STORED = { how: 'random', keepMetApart: false, keepClubsApart: false, seed: 7 };

  it('is asked with the round’s own drawnAt, and starts from the choices of the last draw', async () => {
    world.phases = drawn(STORED);
    await run({ again: true }).result;
    const { seed: _seed, ...choices } = STORED;
    expect(asked()).toEqual({ ...choices, again: { drawnAt: DRAWN_AT } });
    expect(saved()).toMatchObject({ ask: { ...choices, again: { drawnAt: DRAWN_AT } } });
    // What is given wins.
    await run({ again: true, how: 'by-strength', keepMetApart: true }).result;
    expect(asked()).toMatchObject({
      how: 'by-strength',
      keepMetApart: true,
      keepClubsApart: false,
    });
  });

  it('of a round with no stored choice starts from the page’s', async () => {
    world.phases = drawn();
    await run({ again: true }).result;
    expect(asked()).toEqual({ ...PAGE, again: { drawnAt: DRAWN_AT } });
  });

  it('is never drawn unless it is asked for', async () => {
    world.phases = drawn(STORED);
    expect(await refused()).toBe(
      'Pool round 2 is drawn already. Ask the person if they want it drawn anew; then call again with ' +
        '`again`: true. Seats changed by hand since would be lost.',
    );
    expect(checkDrawRound).not.toHaveBeenCalled();
  });

  it('over a bout that started refuses, with no count sent', async () => {
    world.phases = drawn(STORED);
    checkDrawRound.mockRejectedValue(
      conflict('scored_bouts_would_be_discarded', { phaseId: R2, scoredMatches: 2 }),
    );
    expect(await refused({ again: true })).toBe(
      'A bout of pool round 2 has started, ended or been forfeited, and a draft never draws over it. ' +
        "The club's owner can do that on the Pools page of MyClash.",
    );
    expect(JSON.stringify(checkDrawRound.mock.calls)).not.toContain('discard');
  });

  it('of a round not drawn refuses', async () => {
    const words = 'Pool round 2 is not drawn yet: call again without `again`.';
    expect(await refused({ again: true })).toBe(words);
    world.phases = [ROUND_1];
    expect(await refused({ again: true })).toBe(words);
    expect(checkDrawRound).not.toHaveBeenCalled();
  });
});

describe('a tie', () => {
  const tie = {
    into: 'upper',
    part: 0,
    poolId: null,
    poolName: null,
    places: 1,
    entrantIds: [id(301), id(302)],
    names: ['Léa Roux', 'Tom Berger'],
    clubs: [null, null],
  };
  beforeEach(() => {
    checkDrawRound.mockImplementation(async (_t: string, _r: number, dto: { tiePicks?: [] }) => {
      if (!dto.tiePicks) throw conflict('tie_at_cut', { ties: [tie] });
      return CHECK;
    });
  });

  it('is asked of the person, with its level in a round with levels', async () => {
    expect(await refused()).toContain(
      'Fighters are level for the last places: 1 place for Léa Roux, Tom Berger. Ask the person',
    );
    world.formatJson = LEVELS;
    expect(await refused()).toContain('for the last places of the Upper level: 1 place');
  });

  it('is answered by name, and the pick is in the draft', async () => {
    const { h, result } = run({ goesOn: [{ name: 'Tom Berger' }] });
    await result;
    expect(asked()).toEqual({ ...PAGE, tiePicks: [[id(302)]] });
    expect(saved()).toMatchObject({ ask: { ...PAGE, tiePicks: [[id(302)]] } });
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain('format_json');
  });
});

describe('draft_pool_round_draw refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(checkDrawRound).not.toHaveBeenCalled();
  });

  it('a caller who is no admin, another Event’s Tournament and one that is over', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused()).toBe("Only the organisation's admins can make drafts at FAL 2026.");
    expect(await refused({ tournament: 'sabre-open' })).toContain('No Tournament "sabre-open"');
    world.tournamentStatus = 'completed';
    expect(await refused()).toContain('its pool rounds no longer change');
    expect(checkDrawRound).not.toHaveBeenCalled();
  });

  it('clubs kept apart for teams', async () => {
    world.entrantKind = 'team';
    expect(await refused({ keepClubsApart: true })).toBe(
      'A team has no club: call again without `keepClubsApart`.',
    );
    expect(checkDrawRound).not.toHaveBeenCalled();
  });

  // The draw would ignore it.
  it.each<[string, Partial<DraftRoundDrawArgs>]>([
    ['a number of Pools', { poolCount: 3 }],
    ['a Pool size', { targetSize: 6 }],
    ['a Lower size', { lower: { poolCount: 1 } }],
  ])('%s for a round that has its Pools', async (_what, size) => {
    expect(await refused(size)).toBe(
      'Pool round 2 has its Pools already, and a draw fills those: it takes no size. Prepare it again ' +
        'first with draft_pool_round_prepare, then draw it.',
    );
    // A drawn round is not prepared again.
    world.phases = drawn();
    expect(await refused({ ...size, again: true })).toBe(
      'Pool round 2 has its Pools already, and a draw fills those: it takes no size. To make others, ' +
        'delete the round on the Pools page of MyClash first.',
    );
    expect(checkDrawRound).not.toHaveBeenCalled();
  });

  it.each([
    ['round_already_drawn', 'was drawn just now'],
    ['tie_pick_stale', 'changed just now'],
    ['draw_leaves_no_pool', 'a Pool needs at least 2. Check who is still in'],
    ['round_tiers_not_prepared', 'Prepare it again first with draft_pool_round_prepare'],
  ])('what the owner refuses with %s, in the tool’s words', async (code, words) => {
    checkDrawRound.mockRejectedValue(conflict(code));
    expect(await refused()).toContain(words);
  });

  it('a drawn round whose levels do not fit: never "prepare it again"', async () => {
    world.phases = drawn();
    checkDrawRound.mockRejectedValue(conflict('round_tiers_not_prepared'));
    const words = await refused({ again: true });
    expect(words).toContain('Delete the round on the Pools page of MyClash first');
    expect(words).not.toContain('draft_pool_round_prepare');
  });

  it.each([
    ['round_not_over', 'Pool round 1 is not over: every bout is finished before the draw.'],
    ['later_round_drawn', 'Pool round 3 is drawn: the Pools of round 2 no longer change.'],
    ['round_before_missing', 'Pool round 1 has no Pools yet: make it first.'],
  ])('what the owner refuses with %s, in its own words', async (code, message) => {
    checkDrawRound.mockRejectedValue(conflict(code, { message }));
    expect(await refused()).toBe(message);
  });

  it('a size that leaves a Pool with fewer than 2', async () => {
    world.phases = [ROUND_1];
    const message = '3 Fighters in 2 Pools leaves a Pool with fewer than 2: no bout.';
    checkDrawRound.mockRejectedValue(
      new BadRequestException({ code: 'pool_size_below_two', message }),
    );
    expect(await refused({ poolCount: 2 })).toBe(message);
  });

  it('a format MyClash cannot read, with no id', async () => {
    world.formatJson = { poolRounds: 'two' };
    expect(await refused()).toContain("This tournament's format cannot be read.");
  });

  it('a conflict it does not word is a failure, never its words', async () => {
    const cause = conflict('x');
    checkDrawRound.mockRejectedValue(cause);
    await expect(run().result).rejects.toBe(cause);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
