import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { databaseFailed } from '../../common/database-failed';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import type { PrepareCheck } from '../phases/pool-rounds/round-checks';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  mockCheckPrepareRound,
  mockPrepareRound,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import { tournament, yesTo } from './organizer-ai-assistant.registrations.fixtures';
import {
  DRAFTS,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * `prepare_pool_round` in the draft engine (slice S7, ruling 1062): round 2 of the Longsword Open has
 * four Pools, and Marie's draft prepares it again in two Upper Pools and a Lower one. The owner
 * (`BoutWritesService`) is a double: what its check answers is `prepare-round.check.test.ts`'s.
 */
const CHECK: PrepareCheck = {
  kind: 'individual',
  fighters: 16,
  targets: [
    { number: 5, name: 'Gold', size: 4, tier: 'upper' },
    { number: 6, name: 'Pool 6', size: 4, tier: 'upper' },
    { number: 7, name: 'Pool 7', size: 8, tier: 'lower' },
  ],
  was: { pools: 4 },
  placedBoutsGone: 6,
  poolsGone: [{ name: 'Pool 7', tier: 'upper' }],
  dutiesGone: 4,
  newBoutsWithoutTime: 3,
  renumbers: true,
};
const ASK = { poolCount: 2, lower: { poolCount: 1 } };
const ACTION = {
  kind: 'prepare_pool_round',
  tournamentId: TOURNAMENT_1,
  name: 'Longsword Open',
  round: 2,
  entrantKind: 'individual',
  ask: ASK,
  fighters: 16,
  preparedPools: 4,
  pools: CHECK.targets,
  placedBoutsGone: 6,
  poolsGone: CHECK.poolsGone,
  dutiesGone: 4,
  newBoutsWithoutTime: 3,
  renumbers: true,
};
/** The action as the database gives it back: the keys in another order, at every depth. */
const reordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reordered);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, of]) => [key, reordered(of)]),
  );
};

const PUBLIC = { status: 'published', event_kind: 'standard' };
const open = (over: SupabaseRow = {}) => tournament({ events: PUBLIC, ...over });
const world = (...rows: SupabaseRow[]): Record<string, TableSeed> => ({ tournaments: { rows } });
const yes = (action: object = ACTION, ...rows: SupabaseRow[]) =>
  yesTo(action, world(...(rows.length > 0 ? rows : [open()])), 'pool_round_prepare');

const changed = { code: 'event_changed', message: EVENT_CHANGED };
const conflict = (code: string) =>
  new ConflictException({ code, message: `Phase ${TOURNAMENT_1}: ${code}, nothing was changed` });

beforeEach(() => {
  resetHarness();
  mockCheckPrepareRound.mockReset().mockResolvedValue(CHECK);
  mockPrepareRound.mockReset().mockResolvedValue({ phaseId: 'r2', pools: 3, fighters: 16 });
});

describe('the save of a prepared pool round', () => {
  it('is ready, and words the Pools by level, what goes, and what is new', async () => {
    const db = seededWith(world(open()), []);
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [{ ...ACTION }], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'prepare_pool_round',
        tournament: 'Longsword Open',
        round: 2,
        teams: false,
        fighters: 16,
        preparedPools: 4,
        pools: CHECK.targets,
        poolsGone: [{ name: 'Pool 7', tier: 'upper' }],
        placedBoutsGone: 6,
        dutiesGone: 4,
        newBoutsWithoutTime: 3,
        renumbers: true,
      },
    ]);
    expectNoRawIds(draft.readable);
    // It supersedes the older one of its Tournament only.
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'pool_round_prepare',
      tournament_id: TOURNAMENT_1,
    });
    expect(writesTo(db, DRAFTS)[1]?.filters).toContainEqual({
      method: 'eq',
      args: ['tournament_id', TOURNAMENT_1],
    });
  });

  it('leaves out a name that cannot be shown: an id, or an address', async () => {
    seededWith(world(open()), []);
    const action = {
      ...ACTION,
      name: `Open ${TOURNAMENT_1}`,
      pools: [{ number: 5, name: 'marie@example.org', size: 4, tier: null }],
      poolsGone: [{ name: `Pool ${TOURNAMENT_1}`, tier: null }],
    };
    const { readable } = await service().createDraftFromAction(EVENT, 'user-1', [action], {
      source: 'mcp',
    });
    expect(readable[0]).toMatchObject({
      tournament: undefined,
      pools: [{ number: 5, size: 4, tier: null }],
      poolsGone: [{ tier: null }],
    });
    expectNoRawIds(readable);
    expect(JSON.stringify(readable)).not.toContain('@');
  });

  it.each([
    ['round 1', { ...ACTION, round: 1 }, 'the round'],
    ['no name', { ...ACTION, name: '' }, 'the name'],
    ['both sizes', { ...ACTION, ask: { poolCount: 2, targetSize: 6 } }, 'the ask'],
    ['a Pool size of 2', { ...ACTION, ask: { targetSize: 2 } }, 'the ask'],
    ['Pools that are none', { ...ACTION, pools: ['Pool 5'] }, 'the pools'],
    ['501 Pools', { ...ACTION, pools: Array(501).fill(CHECK.targets[0]) }, 'the pools'],
    ['a count below 0', { ...ACTION, placedBoutsGone: -1 }, 'the placedBoutsGone'],
    ['a field of its own', { ...ACTION, discardScoredResults: 3 }, 'something MyClash does not'],
  ])('refuses %s: saved failed, and nothing it holds is quoted', async (_case, action, words) => {
    const errors = await savedErrors(action, world(open()));
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });

  it('refuses a Tournament that is none by its id', async () => {
    const errors = await savedErrors({ ...ACTION, tournamentId: 'longsword' }, world(open()));
    expect(errors).toEqual(['tournamentId must be an id, not a name or a code']);
  });
});

describe('the Apply of a prepared pool round, before its claim', () => {
  it('runs when the owner answers the same, whatever the order of the stored keys', async () => {
    const { db, apply } = yes(reordered(ACTION) as object);
    await apply();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
    expect(mockPrepareRound).toHaveBeenCalledExactlyOnceWith(TOURNAMENT_1, 2, ASK);
    // Before the claim, and again at the write.
    expect(mockCheckPrepareRound.mock.calls).toEqual(Array(2).fill([TOURNAMENT_1, 2, ASK]));
    expect(selectsFor(db.from, 'tournaments')).toEqual(
      Array(2).fill('id, name, status, entrant_kind, events(status, event_kind)'),
    );
    expect(filtersFor(db.from, 'tournaments', 'eq').slice(0, 2)).toEqual([
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
    ]);
  });

  // The owner asks no role and takes any Tournament: an edited draft must not reach another club's.
  it.each<[string, SupabaseRow[]]>([
    ['is gone', [open({ id: 't-other' })]],
    ['is another Event’s', [open({ event_id: 'event-2' })]],
    ['is renamed', [open({ name: 'Sabre Open' })]],
    ['is over', [open({ status: 'completed' })]],
    ['is archived', [open({ status: 'archived' })]],
  ])('refuses when the Tournament %s, and never asks the owner', async (_what, rows) => {
    const { db, apply } = yes(ACTION, ...rows);
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(mockCheckPrepareRound).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it.each<[string, Partial<PrepareCheck>]>([
    ['the kind of its entrants', { kind: 'team' }],
    ['how many go on', { fighters: 15 }],
    [
      'a Pool renamed',
      { targets: [{ ...CHECK.targets[0]!, name: 'Or' }, ...CHECK.targets.slice(1)] },
    ],
    ['a Pool’s seats', { targets: [{ ...CHECK.targets[0]!, size: 5 }, ...CHECK.targets.slice(1)] }],
    [
      'a Pool’s level',
      { targets: [{ ...CHECK.targets[0]!, tier: null }, ...CHECK.targets.slice(1)] },
    ],
    ['a Pool more', { targets: [...CHECK.targets, CHECK.targets[0]!] }],
    ['it is not prepared any more', { was: null }],
    ['the Pools it has', { was: { pools: 5 } }],
    ['the bouts that go', { placedBoutsGone: 7 }],
    ['the Pools that go', { poolsGone: [{ name: 'Pool 7', tier: 'lower' }] }],
    ['a referee put on a Pool that goes', { dutiesGone: 5 }],
    ['the new bouts', { newBoutsWithoutTime: 4 }],
    ['the round after it', { renumbers: false }],
  ])('refuses when the answer changed: %s', async (_what, over) => {
    mockCheckPrepareRound.mockResolvedValue({ ...CHECK, ...over });
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(mockPrepareRound).not.toHaveBeenCalled();
  });

  it('refuses with our words when the round was drawn since, with no id', async () => {
    mockCheckPrepareRound.mockRejectedValue(conflict('round_already_drawn'));
    const { db, apply } = yes();
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;
    expect(refused.getResponse()).toEqual({
      code: 'round_already_drawn',
      message:
        'This pool round was drawn since this draft was shown. Look at the round on the Pools page of ' +
        'MyClash, then ask for a new draft.',
    });
    expect(db.writes).toEqual([]);
  });

  it.each([
    ['a 409', conflict('round_not_in_format')],
    ['a 400', new BadRequestException({ code: 'pool_size_below_two', message: 'x' })],
    ['a 404', new NotFoundException(`Tournament ${TOURNAMENT_1} not found`)],
  ])('any other refusal of the owner’s check, %s, is "changed"', async (_what, cause) => {
    mockCheckPrepareRound.mockRejectedValue(cause);
    await expect(yes().apply()).rejects.toMatchObject({ response: changed });
  });

  it('a read the database refused is no refusal of the round: it passes as it is', async () => {
    quietFailedCalls();
    const cause = databaseFailed('the read of pools', { code: '22P02' });
    mockCheckPrepareRound.mockRejectedValue(cause);
    const { db, apply } = yes();
    await expect(apply()).rejects.toBe(cause);
    expect(db.writes).toEqual([]);
  });
});

describe('the Apply of a prepared pool round, at its write', () => {
  it('the round moved between the two checks: "changed", and nothing is written', async () => {
    mockCheckPrepareRound
      .mockResolvedValueOnce(CHECK)
      .mockResolvedValue({ ...CHECK, fighters: 15 });
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockPrepareRound).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS)[1]?.row).toMatchObject({ status: 'failed' });
  });

  it.each([
    ['round_already_drawn', conflict('round_already_drawn')],
    ['round_changed_meanwhile', conflict('round_changed_meanwhile')],
    // What the owner may say and no draft words: the ground moved.
    ['round_changed_meanwhile', conflict('round_already_prepared')],
    ['round_changed_meanwhile', new NotFoundException(`Phase ${TOURNAMENT_1} not found`)],
  ])('a refusal of the owner’s write is %s in our words, with no id', async (code, cause) => {
    mockPrepareRound.mockRejectedValue(cause);
    const refused = (await yes()
      .apply()
      .catch((e: unknown) => e)) as ConflictException;
    expect(refused).toBeInstanceOf(ConflictException);
    const body = refused.getResponse() as { code: string; message: string };
    expect(body.code).toBe(code);
    expectNoRawIds(body);
    expect(body.message).not.toContain('nothing was changed');
  });

  it('a fault of the owner’s write passes as it is', async () => {
    const cause = new Error('connection lost');
    mockPrepareRound.mockRejectedValue(cause);
    await expect(yes().apply()).rejects.toBe(cause);
  });
});
