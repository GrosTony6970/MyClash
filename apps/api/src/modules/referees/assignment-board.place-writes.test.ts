/**
 * "Assign" names the place it fills (`slotIndex`), not only the role: a place may accept two roles,
 * and a unit may have two places of one role. The payload of the database function is asserted; what
 * it does with it is the cascade probe's.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PAYLOAD, POOL_A, skilled, staffing, world } from './assignment-board.crew-writes.fixtures';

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
