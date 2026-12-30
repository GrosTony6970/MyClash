import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { filtersFor, scopedTo, writesTo } from '../../common/testing/supabase-chain';
import {
  ACCOUNT,
  boardTables,
  build,
  EVENT,
  LICE,
  OTHER_EVENT,
  OTHER_LICE,
  req,
} from './staff.service.live-board.harness';

/**
 * A winner the table decided by hand, on the Live board (ruling 2056). It is read from the record,
 * not from the tablet's one call flag: a medic call and a decision show together, and a piste with no
 * account on it is covered.
 */
const person = (given_name: string, family_name: string) => ({
  persons: { given_name, family_name },
});
const record = (id: string, over: Record<string, unknown> = {}, lice = LICE) => ({
  id,
  note: 'Two hits were not seen',
  reason: 'referee_decision',
  score_policy: 'keep_current',
  winner_registration_id: 'reg-bo',
  winner_team_id: null,
  voided_at: null,
  acknowledged_at: null,
  created_at: '2026-12-30T10:00:00Z',
  tournaments: { event_id: EVENT },
  'tournaments.event_id': EVENT,
  'matches.lice_id': lice,
  matches: {
    id: `m-${id}`,
    lice_id: lice,
    match_number_label: 'L1-P1-M07',
    red_registration_id: 'reg-ana',
    red_team_id: null,
    red: { id: 'reg-ana', ...person('Ana', 'Roux') },
    blue: { id: 'reg-bo', ...person('Bo', 'Lund') },
    phases: { config_json: null, tournaments: { weapon: 'longsword', name: 'Open' } },
    pools: { sort_order: 0 },
  },
  ...over,
});
const SEEN = '2026-12-30T10:01:00Z';
const boardOf = (...rows: object[]) => build(boardTables({ match_forfeits: { rows } }));

describe('the decisions of the Live board', () => {
  it('shows the bout, the winner and the reason on its piste', async () => {
    const [row] = (await boardOf(record('d1')).svc.getLiveBoard(req, EVENT)).rows;
    expect(row!.decisions).toEqual([
      {
        id: 'd1',
        matchId: 'm-d1',
        label: expect.stringContaining('M07'),
        winnerName: 'Bo Lund',
        reason: 'Two hits were not seen',
      },
    ]);
  });

  it('leaves out one acknowledged, one taken back, an organiser’s override and a forfeit', async () => {
    const { svc, supabase } = boardOf(
      record('seen', { acknowledged_at: SEEN }),
      record('gone', { voided_at: SEEN }),
      record('typed', { score_policy: 'explicit' }),
      record('forfeit', { reason: 'injury' }),
      record('elsewhere', {}, OTHER_LICE),
    );
    expect((await svc.getLiveBoard(req, EVENT)).rows[0]!.decisions).toEqual([]);
    expect(filtersFor(supabase.from, 'match_forfeits', 'in')).toEqual([
      ['matches.lice_id', [LICE]],
    ]);
  });

  it('shows beside a medic call, before it and after it, and with no account on the piste', async () => {
    const calls = (over: object) =>
      build(
        boardTables({
          match_forfeits: { rows: [record('d1')] },
          event_staff_accounts: {
            rows: [
              {
                id: ACCOUNT,
                event_id: EVENT,
                display_name: 'Marie',
                role: 'scorekeeper',
                status: 'active',
                ...over,
              },
            ],
          },
        }),
      );
    const medic = { needs_attention: true, needs_attention_reason: 'medic' };
    const [row] = (await calls(medic).svc.getLiveBoard(req, EVENT)).rows;
    expect(row!.attention).toEqual({ reason: 'medic' });
    expect(row!.decisions).toHaveLength(1);

    const noAccount = build(
      boardTables({
        match_forfeits: { rows: [record('d1')] },
        event_staff_lice_assignments: { rows: [] },
      }),
    );
    const [alone] = (await noAccount.svc.getLiveBoard(req, EVENT)).rows;
    expect(alone!.scorer).toBeNull();
    expect(alone!.decisions).toHaveLength(1);
  });
});

describe('the acknowledgement of a decision', () => {
  it('stamps that record, once', async () => {
    const { svc, supabase, assertOrgRole } = boardOf(record('d1'));
    await expect(svc.acknowledgeDecision(req, EVENT, 'd1')).resolves.toEqual({ ok: true });
    const [write] = writesTo(supabase, 'match_forfeits');
    expect(write?.row).toEqual({ acknowledged_at: expect.any(String) });
    expect(scopedTo(write, 'id')).toBe('d1');
    expect(filtersFor(supabase.from, 'match_forfeits', 'is')).toEqual([['acknowledged_at', null]]);
    expect(assertOrgRole).toHaveBeenCalledWith('O1', 'U1', 'scorekeeper');
  });

  it('refuses the record of another Event, and writes nothing', async () => {
    const other = { tournaments: { event_id: OTHER_EVENT }, 'tournaments.event_id': OTHER_EVENT };
    const { svc, supabase } = boardOf(record('d1', other));
    await expect(svc.acknowledgeDecision(req, EVENT, 'd1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(writesTo(supabase, 'match_forfeits')).toEqual([]);
  });
});
