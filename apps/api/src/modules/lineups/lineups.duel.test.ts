import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectsFor } from '../../common/testing/supabase-chain';
import { ANNA, LINEUP_SELECT, LYON, PLACED, TAP, WIRE, setup, stored } from './lineups.fixtures';

/**
 * The duel of a line-up row (slice 6, Calls 15-16, migration 0302): in a series of duels the pad
 * says which duel each pick is for. A relay row, and a pad of before slice 6, say none. Lyon is red
 * (Anna, Ben), Paris is blue (Marc).
 */

const ARGUMENTS = {
  p_client_uuid: TAP,
  p_match_id: 'm1',
  p_team_id: LYON,
  p_turn: 1,
  p_position: 1,
  p_team_slot_id: ANNA,
  p_occurred_at: PLACED,
  p_by_user_id: null,
  p_staff_account_id: 'staff-1',
  p_rewrites: null,
};
const NEW = { ...WIRE, id: 'lineup-new' };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the duel of a tap', () => {
  it('is written with the tap, and answered with it', async () => {
    const t = setup();

    await expect(t.send({ duel: 2 })).resolves.toEqual({ ...NEW, duel: 2 });

    expect(t.db.rpc.mock.calls).toEqual([['record_match_lineup', { ...ARGUMENTS, p_duel: 2 }]]);
  });

  it('is null for a pad that says none, as null or not at all', async () => {
    for (const over of [{ duel: null }, {}]) {
      const t = setup();

      await expect(t.send(over)).resolves.toEqual({ ...NEW, duel: null });

      expect(t.db.rpc.mock.calls).toEqual([
        ['record_match_lineup', { ...ARGUMENTS, p_duel: null }],
      ]);
    }
  });

  it('is read back by name, in the one read of every answer', async () => {
    const t = setup();

    await t.send({ duel: 2 });

    expect(LINEUP_SELECT.split(', ')).toContain('duel');
    expect(selectsFor(t.db.from, 'match_lineups')).toEqual([LINEUP_SELECT, LINEUP_SELECT]);
  });
});

describe('the list', () => {
  it("says each row's duel, and null for a row of none", async () => {
    const t = setup({
      rows: [stored({ id: 'l-1', duel: 2 }), stored({ id: 'l-2', turn: 2, duel: null })],
    });

    await expect(t.service.listMatchLineups('m1')).resolves.toEqual([
      { ...WIRE, id: 'l-1', duel: 2 },
      { ...WIRE, id: 'l-2', turn: 2, duel: null },
    ]);
    expect(selectsFor(t.db.from, 'match_lineups')).toEqual([LINEUP_SELECT]);
  });
});
