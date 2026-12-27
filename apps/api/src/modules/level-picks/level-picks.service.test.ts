import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { LevelPicksService } from './level-picks.service';

/**
 * The organiser's answer about Fighters exactly level (operator, 2026-12-25 and 2026-12-27). It names
 * a run as the server ranks it now: any other list of names is refused, and nothing is saved.
 */
const T = 't-1';
const side = (entrantId: string) => ({ entrantId });
/** Léa, Marc and Tom are level; Ann is above them, alone. */
const ROWS = [
  { entrantId: 'ann', levelWithAbove: false },
  { entrantId: 'lea', levelWithAbove: false },
  { entrantId: 'marc', levelWithAbove: true },
  { entrantId: 'tom', levelWithAbove: true },
];
/** Una and Vic are level in Pool 2 only. */
const POOL_2 = [
  { entrantId: 'una', levelWithAbove: false },
  { entrantId: 'vic', levelWithAbove: true },
];

function setup({ eventStatus = 'running', entrantKind = 'individual' } = {}) {
  const db = mockSupabase({
    level_picks: { rows: [] },
    audit_log: { rows: [] },
    tournaments: {
      rows: [
        { id: T, event_id: 'e-1', entrant_kind: entrantKind, events: { status: eventStatus } },
        { id: 't-other', event_id: 'e-2', entrant_kind: 'team', events: { status: 'completed' } },
      ],
    },
    events: { rows: [{ id: 'e-1', organization_id: 'org-1' }] },
  });
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const after = { rows: ROWS, commonRows: ROWS, byPool: [{ poolId: 'p-2', rows: POOL_2 }] };
  const runs = [{ place: 2, state: 'open', sides: ['lea', 'marc', 'tom'].map(side) }];
  const completion = { announceOnceAnswered: vi.fn(async () => undefined) };
  const leagues = { recomputeForEvent: vi.fn(async () => undefined) };
  const service = new LevelPicksService(
    db as never,
    orgs as never,
    { rankingAfter: vi.fn(async () => after) } as never,
    { getSwissStandings: vi.fn(async () => ({ phaseId: null, rows: [] })) } as never,
    { levelRunsOf: vi.fn(async () => runs) } as never,
    completion as never,
    leagues as never,
  );
  const saved = () => writesTo(db, 'level_picks').map((write) => write.row);
  const pick = (kind: 'seats' | 'places', groups: string[][], poolId?: string) =>
    service.pick(T, { kind, groups, ...(poolId ? { poolId } : {}) }, 'user-1');
  return { db, orgs, service, completion, leagues, saved, pick };
}
const stored = (kind: string, ...groups: string[][]) => ({
  tournament_id: T,
  kind,
  groups: groups.map((registrationIds) => ({ registrationIds })),
});

describe('the final places', () => {
  it('are saved in the order given, audited, and the results follow', async () => {
    const t = setup();

    await t.pick('places', [['tom'], ['lea'], ['marc']]);

    expect(t.saved()).toEqual([stored('places', ['tom'], ['lea'], ['marc'])]);
    expect(writesTo(t.db, 'audit_log')[0]?.row).toMatchObject({
      actor_user_id: 'user-1',
      action: 'tournament.level_picked',
      entity_id: T,
    });
    expect(t.completion.announceOnceAnswered).toHaveBeenCalledWith(T);
    // The League is scored when the Event ends: it did not yet.
    expect(t.leagues.recomputeForEvent).not.toHaveBeenCalled();
  });

  it('are shared by one group, and the Leagues of an Event that is over are scored again', async () => {
    const t = setup({ eventStatus: 'completed' });

    await t.pick('places', [['lea', 'marc', 'tom']]);

    expect(t.saved()).toEqual([stored('places', ['lea', 'marc', 'tom'])]);
    expect(t.leagues.recomputeForEvent).toHaveBeenCalledWith('e-1');
  });

  it('of a team Tournament are saved as teams', async () => {
    const t = setup({ entrantKind: 'team' });
    await t.pick('places', [['lea', 'marc', 'tom']]);
    expect(t.saved()).toEqual([
      { tournament_id: T, kind: 'places', groups: [{ teamIds: ['lea', 'marc', 'tom'] }] },
    ]);
  });

  it.each([
    ['somebody of the run is missing', [['lea'], ['marc']]],
    ['somebody is not in it', [['lea'], ['marc'], ['tom'], ['ann']]],
  ])('are refused when %s: a result was corrected meanwhile', async (_, groups) => {
    const t = setup();
    await expect(t.pick('places', groups)).rejects.toMatchObject({
      response: { code: 'level_run_changed' },
    });
    expect(t.saved()).toEqual([]);
  });

  it.each([
    ['half an order', [['lea', 'marc'], ['tom']]],
    ['one name twice', [['lea'], ['lea'], ['marc'], ['tom']]],
    ['one name', [['lea']]],
  ])('are refused for %s', async (_, groups) => {
    const t = setup();
    await expect(t.pick('places', groups)).rejects.toMatchObject({ status: 400 });
    expect(t.saved()).toEqual([]);
  });

  it('stay saved when what follows them fails', async () => {
    const t = setup({ eventStatus: 'completed' });
    t.completion.announceOnceAnswered.mockRejectedValue(new Error('redis down'));
    const warned = vi.fn();
    (t.service as unknown as { logger: { warn: unknown } }).logger.warn = warned;

    await t.pick('places', [['lea', 'marc', 'tom']]);

    expect(t.saved()).toHaveLength(1);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(t.leagues.recomputeForEvent).toHaveBeenCalledTimes(1);
  });
});

describe('the bracket seats', () => {
  // The fill asked about Léa and Marc: Tom, level too, is out. The answer settles the whole run.
  it('settle the whole run: whoever was not asked about stands after them', async () => {
    const t = setup();

    await t.pick('seats', [['marc'], ['lea']]);

    expect(t.saved()).toEqual([stored('seats', ['marc'], ['lea', 'tom'])]);
    expect(t.completion.announceOnceAnswered).not.toHaveBeenCalled();
  });

  it('are read in one Pool when they are level there only', async () => {
    const t = setup();
    await t.pick('seats', [['vic'], ['una']], 'p-2');
    expect(t.saved()).toEqual([stored('seats', ['vic'], ['una'])]);
  });

  it('are refused to Fighters who are not level', async () => {
    const t = setup();
    await expect(t.pick('seats', [['ann'], ['lea']])).rejects.toMatchObject({
      response: { code: 'level_run_changed' },
    });
    expect(t.saved()).toEqual([]);
  });
});

it('only an admin of the club that runs the Event reads the runs or answers', async () => {
  const t = setup();
  t.orgs.assertOrgRole.mockRejectedValue(new ForbiddenException());

  await expect(t.service.runsOf(T, 'user-2')).rejects.toBeInstanceOf(ForbiddenException);
  await expect(t.pick('places', [['lea', 'marc', 'tom']])).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  expect(t.orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  expect(t.saved()).toEqual([]);
});
