/**
 * "Assign" names the place it fills (`slotIndex`), not only the role: a place may accept two roles,
 * and a unit may have two places of one role. The payload of the database function is asserted; what
 * it does with it is the cascade probe's.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  bout,
  candidate,
  PAYLOAD,
  POOL_A,
  refusal,
  skilled,
  staffing,
  SWISS,
  unit,
  world,
} from './assignment-board.crew-writes.fixtures';

const row = (personId: string, role: string, match: string | null) => ({
  id: `d-${personId}-${role}-${match ?? 'pool'}`,
  person_id: personId,
  pool_id: match ? null : 'pool-a',
  match_id: match,
  role,
  status: 'assigned',
  auto_assigned: false,
  conflicts_jsonb: [],
});
const people = ['marc', 'ref', 'zoe'];

describe('a place that accepts a director or an assessor', () => {
  const rows = {
    pools: [POOL_A()],
    slotConfigByTournament: staffing(['director', 'assessor']),
    candidates: people.map((person) => skilled(person, ['director', 'assessor'])),
  };
  const marc = [row('marc', 'assessor', 'm-2'), row('marc', 'assessor', 'm-4')];
  const pick = { slotIndex: 1, role: 'director', replaces: ['marc'] };

  it('whom she replaces leaves the role he holds the place in, whichever she takes', async () => {
    const { assign, sent } = world({ ...rows, assignments: marc });
    await assign(pick);
    expect(sent()).toEqual([
      {
        ...PAYLOAD,
        p_role: 'director',
        p_other_roles: ['assessor'],
        p_replaced_person_ids: ['marc'],
      },
    ]);
  });

  it('nobody leaves another role when nobody named holds one, or when the place is not named', async () => {
    const asDirector = world({ ...rows, assignments: [row('marc', 'director', null)] });
    await asDirector.assign(pick);
    const unnamed = world({ ...rows, assignments: marc });
    await unnamed.assign({ role: 'director', replaces: ['marc'] });
    expect([...asDirector.sent(), ...unnamed.sent()].map((sent) => sent!['p_other_roles'])).toEqual(
      [[], []],
    );
  });

  it('the board shows both, and offers somebody for the first of its roles they have', async () => {
    const candidates = [skilled('zoe', ['assessor', 'director'])];
    const { service } = world({
      ...rows,
      candidates,
      assignments: [row('ref', 'director', null), ...marc, row('zoe', 'assessor', 'm-1')],
    });
    vi.mocked(service.getBoard).mockRestore();
    const [pool] = (await service.getBoard('event-1')).pools;
    const [place] = pool!.roleSlots;
    expect(place!.holders.map(({ personId, bouts }) => [personId, bouts])).toEqual([
      ['ref', 4],
      ['marc', 2],
      ['zoe', 1],
    ]);
    // Judged as the director Assign would write, so her assessor's duty here is a second role.
    expect(place!.candidates.warning.map((c) => c.reasons.map((r) => r.code))).toEqual([
      ['two_roles'],
    ]);
  });

  it('a place that does not accept the role, or that the unit has not, is a 400', async () => {
    const { assign, sent } = world({
      ...rows,
      slotConfigByTournament: staffing(['director', 'assessor'], ['table']),
    });
    for (const slotIndex of [2, 9])
      await expect(assign({ role: 'director', slotIndex })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    await assign({ role: 'director', slotIndex: 1 });
    expect(sent()).toHaveLength(1);
  });
});

/**
 * Ruling 1072. Marc directs Pool A and fights its first and third bouts: he holds the two others, and
 * his own two are empty. Marie picks somebody for the place: for the empty bouts, or for the Pool.
 */
describe('Assign on the empty bouts of a place', () => {
  const MARC = [row('marc', 'table', 'm-2'), row('marc', 'table', 'm-4')];
  const candidates = ['lea', 'ref', 'zoe'].map((person) => candidate(person));
  const fill = { slotIndex: 1, onlyEmptyBouts: true };
  const boardOf = async (rows: Parameters<typeof world>[0]) => {
    const { service } = world({ candidates, ...rows });
    vi.mocked(service.getBoard).mockRestore();
    return (await service.getBoard('event-1')).pools[0]!.roleSlots;
  };

  it('writes the bouts nobody holds, replaces nobody, and says what it has seen', async () => {
    const { assign, sent } = world({ candidates, pools: [POOL_A()], assignments: MARC });
    await assign(fill);
    expect(sent()).toEqual([
      {
        ...PAYLOAD,
        p_match_ids: ['m-1', 'm-3'],
        p_replaced_person_ids: [],
        p_seen_row_ids: MARC.map(({ id }) => id),
      },
    ]);
  });

  it('nobody holds the place any more: its "empty bouts" are the whole Pool, and that is a 409', async () => {
    const { assign, sent } = world({ candidates, pools: [POOL_A()], assignments: [] });
    await expect(refusal(assign(fill))).resolves.toMatchObject({ code: 'referee_pool_changed' });
    expect(sent()).toEqual([]);
  });

  it('the whole Pool is as before: every bout, everybody, and nothing about what was seen', async () => {
    const { assign, sent } = world({ candidates, pools: [POOL_A()], assignments: MARC });
    await assign({ slotIndex: 1 });
    expect(sent()).toEqual([PAYLOAD]);
  });

  it('leaves alone an empty bout that has started; when all of them have, 409', async () => {
    const started = world({ candidates, pools: [POOL_A(['running'])], assignments: MARC });
    await started.assign(fill);
    expect(started.sent().map((sent) => sent!['p_match_ids'])).toEqual([['m-3']]);
    const none = world({
      candidates,
      pools: [POOL_A(['completed', 'scheduled', 'running'])],
      assignments: MARC,
    });
    await expect(refusal(none.assign(fill))).resolves.toMatchObject({
      code: 'referee_pool_changed',
    });
    expect(none.sent()).toEqual([]);
  });

  it('two assessors: the empty bouts are those of the place she clicked', async () => {
    const assignments = [
      ...['m-1', 'm-2', 'm-3', 'm-4'].map((match) => row('zoe', 'table', match)),
      ...MARC,
    ];
    const rows = {
      candidates,
      pools: [POOL_A()],
      assignments,
      slotConfigByTournament: staffing(['table'], ['table']),
    };
    const { assign, sent } = world(rows);
    await assign({ ...fill, slotIndex: 2 });
    expect(sent()[0]).toMatchObject({ p_match_ids: ['m-1', 'm-3'], p_replaced_person_ids: [] });
    await expect(refusal(assign({ ...fill, slotIndex: 1 }))).resolves.toMatchObject({
      code: 'referee_pool_changed',
    });
  });

  it('a place of two roles: who came in its other role since refuses it too', async () => {
    const roles = ['table', 'assessor'];
    const { assign, sent } = world({
      candidates: [skilled('ref', roles)],
      pools: [POOL_A()],
      assignments: MARC,
      slotConfigByTournament: staffing(roles),
    });
    await assign(fill);
    expect(sent()[0]).toMatchObject({ p_role: 'table', p_other_roles: ['assessor'] });
  });

  it('is judged on these bouts alone, bout by bout', async () => {
    // He referees Pool C on another piste during Marc's first bout: busy for the whole Pool only.
    const poolC = unit('pool-c', 'pool', [
      { ...bout('c-1', '10:05', 'reg-dan', 'reg-eve'), liceId: 'lice-2' },
    ]);
    const assignments = [...MARC, { ...row('ref', 'table', null), pool_id: 'pool-c' }];
    const { assign, sent } = world({ candidates, pools: [POOL_A(), poolC], assignments });
    await expect(refusal(assign({ slotIndex: 1 }))).resolves.toMatchObject({
      code: 'referee_impossible',
    });
    await assign(fill);
    expect(sent()).toHaveLength(1);

    // Léa fights both of the empty bouts: she may take none of them, confirmed or not.
    await expect(
      refusal(assign({ ...fill, personId: 'lea', confirm: true })),
    ).resolves.toMatchObject({ code: 'referee_impossible' });
    expect(sent()).toHaveLength(1);
  });

  it('a Swiss round is filled bout by bout, with no Pool', async () => {
    const { assign, sent } = world({
      candidates,
      pools: [SWISS()],
      assignments: [row('zoe', 'table', 's-1')],
    });
    await assign({ ...fill, poolId: 'swiss-r1-l1' });
    expect(sent()[0]).toMatchObject({
      p_pool_id: null,
      p_match_ids: ['s-2'],
      p_waiting_only: true,
      p_seen_row_ids: ['d-zoe-table-s-1'],
    });
  });

  it('asks which place when the caller does not say it', async () => {
    const { assign } = world({ candidates, pools: [POOL_A()], assignments: MARC });
    await expect(assign({ onlyEmptyBouts: true })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the board offers both choices, each with its own verdicts', async () => {
    const [place] = await boardOf({ pools: [POOL_A()], assignments: MARC });
    const names = (group: Array<{ personId: string }>) => group.map((c) => c.personId);
    expect(place!.emptyBouts!.count).toBe(2);
    // Léa fights the empty bouts and no other: the rest of the Pool is hers after a confirm.
    expect(names(place!.emptyBouts!.candidates.blocked)).toEqual(['lea']);
    expect(names(place!.candidates.warning)).toEqual(['lea']);
    expect(names(place!.emptyBouts!.candidates.recommended)).toEqual(['ref', 'zoe']);
  });

  it.each([
    ['empty', undefined, []],
    ['complete', undefined, ['m-1', 'm-2', 'm-3', 'm-4']],
    ['whose empty bouts have started', ['completed', 'scheduled', 'running'], ['m-2', 'm-4']],
    ['held on bouts that have started only', ['completed'], ['m-1']],
  ])('offers no choice on a place %s', async (_what, statuses, matches) => {
    const [place] = await boardOf({
      pools: [POOL_A(statuses)],
      assignments: matches.map((match) => row('marc', 'table', match)),
    });
    expect(place!.emptyBouts).toBeUndefined();
  });
});
