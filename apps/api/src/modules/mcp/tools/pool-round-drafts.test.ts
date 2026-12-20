import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import type { PrepareCheck } from '../../phases/pool-rounds/round-checks';
import {
  assertOrgRole,
  caller,
  checkPrepareRound,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  id,
  resetWorld,
  savedDraft,
  sealedIn,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftPoolRoundPrepare, type DraftRoundPrepareArgs } from './pool-round-drafts';

/**
 * `draft_pool_round_prepare` (slice S7; rulings 1049, 1050, 1062.3). Marie asks Claude to prepare round 2
 * of the Longsword Open in two Pools. The tool asks the owner what it would do, saves ONE draft of the
 * answer, and no Pool is made before her "yes".
 */
const CHECK: PrepareCheck = {
  kind: 'individual',
  fighters: 12,
  targets: [
    { number: 5, name: 'Pool 5', size: 6, tier: null },
    { number: 6, name: 'Pool 6', size: 6, tier: null },
  ],
  was: null,
  placedBoutsGone: 0,
  poolsGone: [],
  dutiesGone: 0,
  newBoutsWithoutTime: 30,
  renumbers: false,
};

function run(over: Partial<DraftRoundPrepareArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', round: 2, ...over };
  return { h, result: draftPoolRoundPrepare(args, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(over: Partial<DraftRoundPrepareArgs> = {}) {
  const { h, result } = run(over);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

const conflict = (code: string, message = `Phase ${TOURNAMENT}`) =>
  new ConflictException({ code, message });

beforeEach(() => {
  resetWorld();
  checkPrepareRound.mockResolvedValue(CHECK);
});

describe('draft_pool_round_prepare saves one draft', () => {
  it('of what the owner answers, with the sizes as they were asked', async () => {
    const readable = [{ kind: 'prepare_pool_round', round: 2 }];
    createDraftFromAction.mockResolvedValue(savedDraft({ readable }));
    const { h, result } = run({ poolCount: 2, lower: { targetSize: 6 } });
    const answer = await result;

    expect(checkPrepareRound).toHaveBeenCalledExactlyOnceWith(TOURNAMENT, 2, {
      poolCount: 2,
      lower: { targetSize: 6 },
    });
    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'prepare_pool_round',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          round: 2,
          entrantKind: 'individual',
          ask: { poolCount: 2, lower: { targetSize: 6 } },
          fighters: 12,
          preparedPools: null,
          pools: CHECK.targets,
          placedBoutsGone: 0,
          poolsGone: [],
          dutiesGone: 0,
          newBoutsWithoutTime: 30,
          renumbers: false,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: readable, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain(
      'id, name, status, entrant_kind, events(status, event_kind)',
    );
    expect(filtersFor(h.supabase.from, 'tournaments', 'eq').slice(-2)).toEqual([
      ['id', TOURNAMENT],
      ['event_id', EVENT],
    ]);
  });
});

describe('draft_pool_round_prepare refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(checkPrepareRound).not.toHaveBeenCalled();
  });

  it('a caller who is no admin, an unknown Tournament and one that is over', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused()).toBe("Only the organisation's admins can make drafts at FAL 2026.");
    // Another Event's Tournament: the owner would take it.
    expect(await refused({ tournament: 'sabre-open' })).toBe(
      'No Tournament "sabre-open" at FAL 2026 that you can see.',
    );
    for (const status of ['completed', 'archived']) {
      world.tournamentStatus = status;
      expect(await refused()).toBe(
        'This Tournament has ended or been archived: its pool rounds no longer change.',
      );
    }
    expect(checkPrepareRound).not.toHaveBeenCalled();
  });

  it('a round that is drawn: drawn again, or deleted first', async () => {
    checkPrepareRound.mockRejectedValue(conflict('round_already_drawn'));
    expect(await refused()).toBe(
      'Pool round 2 is drawn already, so it is not prepared again. To draw it anew into its Pools, call ' +
        'draft_pool_round_draw with `again`: true. To make other Pools, delete the round on the Pools ' +
        'page of MyClash first.',
    );
  });

  it.each([
    ['round_not_in_format', 'The Tournament has 1 pool round(s): round 2 is not one it prepares.'],
    ['round_before_missing', 'Pool round 1 has no Pools yet: make it first.'],
    ['format_damaged', "This tournament's format cannot be read. Repair it on its Format tab."],
  ])('what the owner refuses with %s, in its own words', async (code, words) => {
    checkPrepareRound.mockRejectedValue(conflict(code, words));
    expect(await refused()).toBe(words);
  });

  it.each([
    ['pool_size_below_two', '12 Fighters in 7 Pools leaves a Pool with fewer than 2: no bout.'],
    ['round_has_no_tiers', 'Pool round 2 has no levels: it has no Lower Pools to size.'],
  ])('a size the owner refuses with %s, in its own words', async (code, message) => {
    checkPrepareRound.mockRejectedValue(new BadRequestException({ code, message }));
    expect(await refused({ poolCount: 7 })).toBe(message);
  });

  it.each([
    ['a conflict it does not word', conflict('x', `Phase ${id(6)}`)],
    ['a fault', new Error('connection lost')],
  ])('%s is a failure, never its words', async (_what, cause) => {
    checkPrepareRound.mockRejectedValue(cause);
    const { result } = run();
    await expect(result).rejects.toBe(cause);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
