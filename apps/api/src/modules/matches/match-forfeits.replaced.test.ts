import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor, supabaseChain } from '../../common/testing/supabase-chain';
import { MOVED } from './match-forfeits.fighter-repair.fixtures';
import {
  CHLOES,
  door,
  ENDED,
  MUST_BELONG,
  PAULS,
  rows,
  settled,
  touched,
  UNCLOSED,
} from './match-forfeits.replaced.fixtures';
import { refuseFirstUpdate } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Ruling 1215: a forfeit a reserve closed is no live record of the bout, so the reserve forfeits as
 * any Fighter. It stays a cause of its own Fighter's status, who is settled at every press on it.
 */

beforeEach(() => {
  vi.mocked(captureApiException).mockClear();
  quietFailedCalls();
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('the reserve forfeits as any Fighter', () => {
  it.each([
    ['from the panel', 'voluntary', false, 'forfeit'],
    ['by a black card', 'black_card_1', true, 'black_card'],
  ])('%s: her record, her bout ended, Paul’s record untouched', async (_, reason, byCard, end) => {
    const opened = door();

    await expect(opened.press('reg-chloe', reason, byCard)).resolves.toMatchObject({
      id: 'forfeit-new',
      forfeiting_registration_id: 'reg-chloe',
    });

    expect(rows(opened, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({
        forfeiting_registration_id: 'reg-chloe',
        winner_registration_id: 'reg-marc',
        previous_match_state: expect.objectContaining({ status: 'paused' }),
      }),
    ]);
    expect(rows(opened, 'matches', 'update')).toEqual([
      expect.objectContaining({
        status: 'completed',
        winner_registration_id: 'reg-marc',
        end_reason: end,
      }),
    ]);
    expect(touched(opened)).not.toContain('forfeit-paul');
    expect(selectsFor(opened.db.from, 'match_forfeits')[0]).toBe('*');
    expect(filtersFor(opened.db.from, 'match_forfeits', 'eq')[0]).toEqual(['match_id', 'match-1']);
    expect(filtersFor(opened.db.from, 'match_forfeits', 'is')[0]).toEqual(['voided_at', null]);
  });

  it('sent again over her own record and a bout in play: hers is repaired, not Paul’s', async () => {
    const opened = door([PAULS, { ...CHLOES, resulting_match_state: {} }]);

    await expect(opened.press('reg-chloe')).resolves.toMatchObject({ id: 'forfeit-chloe' });

    expect(rows(opened, 'match_forfeits', 'insert')).toEqual([]);
    expect(rows(opened, 'matches', 'update')).toEqual([expect.objectContaining(ENDED)]);
    expect(touched(opened)).toEqual(['forfeit-chloe']);
  });

  it('sent again over her bout ended, her stamp missing: done (ruling 1214)', async () => {
    const opened = door([PAULS, { ...CHLOES, resulting_match_state: {} }], ENDED);

    await expect(opened.press('reg-chloe')).resolves.toMatchObject({ id: 'forfeit-chloe' });

    expect(touched(opened)).toEqual(['forfeit-chloe']);
  });

  it('a no-show too: the next reserve is seated, never the Fighter she replaced', async () => {
    // Luc forfeited a bout of his own, live: no reserve closed it.
    const lucs = { ...CHLOES, id: 'forfeit-luc', match_id: 'match-9' };
    const opened = door([PAULS, { ...lucs, forfeiting_registration_id: 'reg-luc' }], {
      status: 'scheduled',
    });

    await opened.press('reg-chloe');

    expect(rows(opened, 'matches', 'update')).toEqual([
      expect.objectContaining({ red_registration_id: 'reg-luc' }),
    ]);
    expect(rows(opened, 'bracket_slots', 'update')).toEqual([
      expect.objectContaining({ registration_a_id: 'reg-luc' }),
    ]);
    // Her record is closed by Luc, in its turn.
    expect(rows(opened, 'match_forfeits', 'update')[0]).toEqual({
      replaced_at: expect.anything(),
      updated_at: expect.anything(),
      replacement_registration_id: 'reg-luc',
    });
    expect(touched(opened)).toEqual(['forfeit-new', 'forfeit-new']);
    expect(selectsFor(opened.db.from, 'match_forfeits')).toContain('forfeiting_registration_id');
    expect(filtersFor(opened.db.from, 'match_forfeits', 'eq')).toContainEqual([
      'tournament_id',
      'tournament-1',
    ]);
  });

  it('a voided record names nobody: a Fighter whose forfeit was taken back is a reserve again', async () => {
    const opened = door([{ ...PAULS, voided_at: '2026-11-30T10:30:00Z' }], { status: 'scheduled' });

    await opened.press('reg-chloe');

    expect(rows(opened, 'matches', 'update')).toEqual([
      expect.objectContaining({ red_registration_id: 'reg-paul' }),
    ]);
  });

  it('who was replaced cannot be read: reported, no reserve is named, her bout is forfeited', async () => {
    const opened = door([PAULS], { status: 'scheduled' });
    const seeded = opened.db.from.getMockImplementation()!;
    opened.db.from.mockImplementation((table: string) => {
      const chain = seeded(table);
      const { select } = chain;
      if (table === 'match_forfeits')
        chain.select = vi.fn((columns: string) =>
          columns === 'forfeiting_registration_id'
            ? supabaseChain({ data: null, error: { code: '', message: 'fetch failed' } })
            : select(columns),
        ) as never;
      return chain;
    });

    await expect(opened.press('reg-chloe')).resolves.toMatchObject({ id: 'forfeit-new' });

    expect(rows(opened, 'bracket_slots', 'update')).toEqual([]);
    expect(rows(opened, 'matches', 'update')).toEqual([
      expect.objectContaining({ status: 'completed', winner_registration_id: 'reg-marc' }),
    ]);
    expect(captureApiException).toHaveBeenCalledTimes(1);
  });

  it('an organiser’s override of her bout is recorded: Paul’s closed record is no conflict', async () => {
    const opened = door([PAULS], { ...ENDED, end_reason: 'points' });

    await opened.service.createForfeit('match-1', {
      forfeitingRegistrationId: 'reg-chloe',
      reason: 'admin_correction',
      explicitScores: { forfeitingScore: 2, opponentScore: 5 },
    } as never);

    expect(rows(opened, 'match_forfeits', 'insert')).toHaveLength(1);
  });
});

describe('a close the first press did not land', () => {
  it('the reserve’s forfeit closes it, then is recorded', async () => {
    const opened = door([UNCLOSED]);

    await expect(opened.press('reg-chloe')).resolves.toMatchObject({ id: 'forfeit-new' });

    expect(opened.db.writes.slice(0, 2).map(({ table, op }) => [table, op])).toEqual([
      ['match_forfeits', 'update'],
      ['match_forfeits', 'insert'],
    ]);
    expect(rows(opened, 'match_forfeits', 'update')[0]).toEqual({
      replaced_at: expect.anything(),
      updated_at: expect.anything(),
    });
    expect(touched(opened)[0]).toBe('forfeit-paul');
    expect(settled(opened)).toEqual(['reg-paul', 'reg-chloe']);
  });

  it('a close that fails again is an error: nothing is recorded', async () => {
    const opened = door([UNCLOSED]);
    refuseFirstUpdate(opened.db, 'match_forfeits');

    await expect(opened.press('reg-chloe')).rejects.toThrow('the write of match_forfeits');

    expect(rows(opened, 'match_forfeits', 'insert')).toEqual([]);
    expect(rows(opened, 'matches', 'update')).toEqual([]);
  });

  it('a team’s record is never closed by a side it names not as a Registration', async () => {
    const team = { ...UNCLOSED, forfeiting_registration_id: null, forfeiting_team_id: 'team-a' };
    const opened = door([{ ...team, winner_registration_id: null, winner_team_id: 'team-b' }], {
      red_registration_id: null,
      blue_registration_id: null,
      red_team_id: 'team-c',
      blue_team_id: 'team-b',
      ...ENDED,
      winner_registration_id: null,
      winner_team_id: 'team-b',
    });

    await opened.service
      .createForfeit('match-1', { forfeitingTeamId: 'team-c', reason: 'voluntary' } as never)
      .catch(() => null);

    expect(rows(opened, 'match_forfeits', 'update')).not.toContainEqual(
      expect.objectContaining({ replaced_at: expect.anything() }),
    );
  });
});

// The settle of the first press may have failed, and the bracket page may name Chloé by now.
describe('the replaced Fighter is settled at every press on the bout (ruling 1212)', () => {
  it.each([
    ['in play', {}],
    ['completed', { ...ENDED, end_reason: 'points' }],
  ])('a bout %s, pressed for the reserve: Paul is settled', async (_, bout) => {
    const opened = door([PAULS], bout);

    await opened.press('reg-chloe').catch(() => null);

    expect(settled(opened)[0]).toBe('reg-paul');
  });

  it('his settle fails: reported, and the reserve’s forfeit goes on', async () => {
    const opened = door();
    opened.status.settle.mockRejectedValueOnce(new Error('a blip'));

    await expect(opened.press('reg-chloe')).resolves.toMatchObject({ id: 'forfeit-new' });

    expect(captureApiException).toHaveBeenCalledTimes(1);
    expect(rows(opened, 'matches', 'update')).toHaveLength(1);
  });

  it('pressed for Paul, his settle moved him: done (ruling 1214), and nothing else is written', async () => {
    const opened = door();
    opened.status.settle.mockResolvedValueOnce(MOVED);

    await expect(opened.press('reg-paul')).resolves.toMatchObject({ id: 'forfeit-paul' });

    expect(opened.db.writes).toEqual([]);
  });

  // Put back on the bout by hand and replaced again: two closed records of his.
  it('pressed for Paul over two closed records: the first settle moved him, so it is done', async () => {
    const opened = door([PAULS, { ...PAULS, id: 'forfeit-paul-2' }]);
    opened.status.settle.mockResolvedValueOnce(MOVED);

    await expect(opened.press('reg-paul')).resolves.toMatchObject({
      forfeiting_registration_id: 'reg-paul',
    });

    expect(opened.status.settle).toHaveBeenCalledTimes(2);
  });

  it('pressed for Paul, nothing left to settle: refused', async () => {
    const opened = door();

    await expect(opened.press('reg-paul')).rejects.toEqual(
      new BadRequestException({ message: MUST_BELONG, code: 'not_a_side' }),
    );

    expect(settled(opened)).toEqual(['reg-paul']);
    expect(opened.db.writes).toEqual([]);
  });

  it('pressed for Paul, his settle fails again: an error, not reported as done', async () => {
    const opened = door();
    opened.status.settle.mockRejectedValueOnce(new Error('a blip'));

    await expect(opened.press('reg-paul')).rejects.toThrow('a blip');

    expect(captureApiException).not.toHaveBeenCalled();
  });

  it('his black card’s own forfeit is refused, moved or not (1208 to 1210)', async () => {
    const opened = door();
    opened.status.settle.mockResolvedValueOnce(MOVED);

    await expect(opened.press('reg-paul', 'black_card_1', true)).rejects.toThrow(MUST_BELONG);
  });

  it('pressed for Paul over the reserve’s finished bout: settled, refused', async () => {
    const opened = door([PAULS], { ...ENDED, end_reason: 'points' });
    opened.status.settle.mockResolvedValueOnce(MOVED);

    await expect(opened.press('reg-paul')).rejects.toThrow('Match is already closed');

    expect(opened.status.settle).toHaveBeenCalledTimes(1);
    expect(opened.db.writes).toEqual([]);
  });
});
