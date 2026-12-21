/**
 * Two places of one role on one unit: somebody in the first one cannot take the second one on the same
 * bouts, and somebody replaced in one may leave the other with it. The picker and Assign answer the
 * same. It is no rule of ADR-016, so the checker says nothing of it.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  candidate,
  PAYLOAD,
  POOL_A,
  refusal,
  skilled,
  staffing,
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
const on = (personId: string, role: string, ...matches: string[]) =>
  matches.map((match) => row(personId, role, match));
type World = NonNullable<Parameters<typeof world>[0]>;
const slotsShown = async (rows: World) => {
  const { service } = world(rows);
  vi.mocked(service.getBoard).mockRestore();
  const { pools, unscheduledPools } = await service.getBoard('event-1');
  return [...pools, ...unscheduledPools][0]!.roleSlots;
};
const blocked = (groups: {
  blocked: Array<{ personId: string; reasons: Array<{ code: string }> }>;
}) => groups.blocked.map((c) => [c.personId, c.reasons.map((r) => r.code)]);

/** Zoé is the first assessor on the four bouts, Marc the second one on two of them. */
const TWO: World = {
  pools: [POOL_A()],
  candidates: ['marc', 'ref', 'zoe'].map(candidate),
  slotConfigByTournament: staffing(['table'], ['table']),
  assignments: [
    ...on('zoe', 'table', 'm-1', 'm-2', 'm-3', 'm-4'),
    ...on('marc', 'table', 'm-2', 'm-4'),
  ],
};
const second = { slotIndex: 2, personId: 'zoe', replaces: ['marc'] };

describe('somebody in the first place of a role cannot take the second one', () => {
  it('is greyed with the reason, for the empty bouts and for the whole Pool', async () => {
    const place = (await slotsShown(TWO))[1]!;
    expect(place.holders.map((h) => h.personId)).toEqual(['marc']);
    expect(blocked(place.candidates)).toEqual([['zoe', ['other_place']]]);
    expect(blocked(place.emptyBouts!.candidates)).toEqual([['zoe', ['other_place']]]);
  });

  it('is refused at the write, whichever bouts are asked, and nothing is sent', async () => {
    const { assign, sent } = world(TWO);
    for (const asked of [second, { slotIndex: 2, personId: 'zoe', onlyEmptyBouts: true }]) {
      await expect(refusal(assign(asked))).resolves.toMatchObject({
        code: 'referee_in_other_place',
      });
    }
    expect(sent()).toEqual([]);
  });

  it('may take again the place she is in, and somebody else may take the second one', async () => {
    const { assign, sent } = world(TWO);
    await assign({ slotIndex: 1, personId: 'zoe', replaces: ['zoe'] });
    await assign({ ...second, personId: 'ref' });
    expect(sent().map((write) => write!['p_person_id'])).toEqual(['zoe', 'ref']);
  });

  it('may take the empty bouts when hers are others, and not the whole Pool', async () => {
    const rows = {
      ...TWO,
      assignments: [
        // The first place: Marc on two bouts, Paul on the two others. The second: Zoé beside Marc.
        ...on('marc', 'table', 'm-1', 'm-2'),
        ...on('paul', 'table', 'm-3', 'm-4'),
        ...on('zoe', 'table', 'm-1', 'm-2'),
      ],
    };
    const place = (await slotsShown(rows))[1]!;
    expect(place.holders.map((h) => h.personId)).toEqual(['zoe']);
    expect(blocked(place.emptyBouts!.candidates)).toEqual([]);
    expect(blocked(place.candidates)).toEqual([['marc', ['other_place']]]);

    const { assign, sent } = world(rows);
    await assign({ slotIndex: 2, personId: 'marc', onlyEmptyBouts: true });
    expect(sent()).toEqual([
      expect.objectContaining({ p_match_ids: ['m-3', 'm-4'], p_replaced_person_ids: [] }),
    ]);
    await expect(
      refusal(assign({ slotIndex: 2, personId: 'marc', replaces: ['zoe'] })),
    ).resolves.toMatchObject({ code: 'referee_in_other_place' });
  });

  it('a Pool with no bout yet: the whole of it is held', async () => {
    const rows = {
      ...TWO,
      pools: [unit('pool-a', 'pool', [])],
      assignments: [row('zoe', 'table', null), row('marc', 'table', null)],
    };
    const [first, other] = await slotsShown(rows);
    expect(first!.holders.map((h) => h.personId)).toEqual(['marc']);
    expect(blocked(other!.candidates)).toEqual([['marc', ['other_place']]]);
  });

  it('another role on the same bouts is the checker’s question, not this one', async () => {
    const rows = {
      ...TWO,
      candidates: [skilled('zoe', ['table', 'assessor'])],
      slotConfigByTournament: staffing(['table'], ['assessor']),
      assignments: on('zoe', 'table', 'm-1', 'm-2', 'm-3', 'm-4'),
    };
    const [, assessor] = await slotsShown(rows);
    const both = { ...rows, assignments: [...rows.assignments, ...on('zoe', 'assessor', 'm-1')] };
    // In both places, one in each role: the second one is hers to complete.
    for (const slot of [assessor!, (await slotsShown(both))[1]!]) {
      expect(blocked(slot.candidates)).toEqual([]);
      expect(slot.candidates.warning.map((c) => c.reasons.map((r) => r.code))).toEqual([
        ['two_roles'],
      ]);
    }
  });
});

describe('who leaves another place with this one', () => {
  /** Marc directs the Pool in its first place, and is its assessor in the second one. */
  const rows: World = {
    ...TWO,
    candidates: ['marc', 'ref'].map((person) => skilled(person, ['director', 'table'])),
    slotConfigByTournament: staffing(['director', 'table'], ['table']),
    assignments: [
      ...on('marc', 'director', 'm-1', 'm-2', 'm-3', 'm-4'),
      ...on('marc', 'table', 'm-1', 'm-2', 'm-3', 'm-4'),
    ],
  };

  it('is said on the place that takes both roles, for the role that takes both', async () => {
    const [first, other] = await slotsShown(rows);
    expect(first!.alsoLeave).toEqual([{ displayName: 'marc', role: 'table', slotIndex: 2 }]);
    // Taking the assessor's place leaves him director: the write names no other role.
    expect(other!.alsoLeave).toBeUndefined();

    // What the write does with these arguments is the cascade probe's: both roles go.
    const { assign, sent } = world(rows);
    await assign({ slotIndex: 1, role: 'table', replaces: ['marc'] });
    expect(sent()).toEqual([
      { ...PAYLOAD, p_other_roles: ['director'], p_replaced_person_ids: ['marc'] },
    ]);
  });

  it('is not said when his other place is on bouts that have started only', async () => {
    const started = {
      ...rows,
      pools: [POOL_A(['completed'])],
      assignments: [...on('marc', 'director', 'm-1', 'm-2'), ...on('marc', 'table', 'm-1')],
    };
    expect((await slotsShown(started))[0]!.alsoLeave).toBeUndefined();
  });
});
