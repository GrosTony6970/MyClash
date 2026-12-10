/**
 * What the team status door refuses (slice 8, D3; Call 84's order; rulings 1344, Call 85, Race 1),
 * and that a refusal writes nothing: no status, no forfeit, no bout, no audit line, no hand-off.
 */
import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { queriedTables, writesTo } from '../../common/testing/supabase-chain';
import type { SetTeamOutDto } from './dto/teams.dto';
import {
  answer,
  bout,
  boutAndStatusWrites,
  LYON,
  LYON_PARIS,
  lyonRow,
  NOW,
  PARIS,
  TAKEN_OUT,
  teamDoor,
} from './team-status.fixtures';

const WITHDRAW = { outStatus: 'withdrawn', expected: null } as const;

/** The refusal's `reason` (a team refusal) or `code` (the shared ones). */
async function refusalOf(pending: Promise<unknown>): Promise<unknown> {
  const error = await pending.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConflictException);
  const body = (error as ConflictException).getResponse() as { reason?: string; code?: string };
  return body.reason ?? body.code;
}

/** A press refused before any write: nothing written, nothing handed on, no audit line. */
function expectNothingWritten(door: ReturnType<typeof teamDoor>) {
  expect(door.db.writes.filter((w) => w.table !== 'teams' || w.op !== 'update')).toEqual([]);
  expect(writesTo(door.db, 'audit_log')).toEqual([]);
  expect(door.completion.onMatchCompleted).not.toHaveBeenCalled();
}

describe('refusals, in Call 84’s order', () => {
  it('a team of another Tournament: 404, nothing read past it, nothing written', async () => {
    const door = teamDoor({ teams: [answer(null)] });
    await expect(door.press(WITHDRAW)).rejects.toBeInstanceOf(NotFoundException);
    expect(queriedTables(door.db.from)).toEqual(['teams']);
    expect(door.db.writes).toEqual([]);
  });

  const stored = (status: 'withdrawn' | null, body: SetTeamOutDto) => {
    const door = teamDoor({ teams: [answer(lyonRow(status, status ? NOW : null))] });
    return { door, refused: refusalOf(door.press(body)) };
  };

  it('Withdrawn to Disqualified in one press: team_out_switch', async () => {
    const { door, refused } = stored('withdrawn', {
      outStatus: 'disqualified',
      expected: 'withdrawn',
    });
    expect(await refused).toBe('team_out_switch');
    expect(door.db.writes).toEqual([]);
  });

  it('a stale list (expected in, stored Withdrawn): team_status_changed before the switch', async () => {
    const { door, refused } = stored('withdrawn', { outStatus: 'disqualified', expected: null });
    expect(await refused).toBe('team_status_changed');
    expect(door.db.writes).toEqual([]);
  });

  it('a stale list (expected Withdrawn, stored in): team_status_changed', async () => {
    const { door, refused } = stored(null, { outStatus: 'withdrawn', expected: 'withdrawn' });
    expect(await refused).toBe('team_status_changed');
    expect(door.db.writes).toEqual([]);
  });

  it('no retry path: the same press again is team_status_changed, and no follow runs', async () => {
    const { door, refused } = stored('withdrawn', WITHDRAW);
    expect(await refused).toBe('team_status_changed');
    expect(door.db.writes).toEqual([]);
    expect(queriedTables(door.db.from)).not.toContain('phases');
    expectNothingWritten(door);
  });

  it('a Match of the team running, or paused: team_withdraw_bout_running (ruling 1344)', async () => {
    for (const status of ['running', 'paused']) {
      const door = teamDoor({
        teams: TAKEN_OUT(),
        bouts: [LYON_PARIS, bout('m-live', PARIS, LYON, { status })],
      });
      expect(await refusalOf(door.press(WITHDRAW))).toBe('team_withdraw_bout_running');
      expect(door.db.writes).toEqual([]);
    }
  });

  it('two presses at once (Race 1): the write finds no row, team_status_changed', async () => {
    const door = teamDoor({ teams: [answer(lyonRow()), answer(null)] });
    expect(await refusalOf(door.press(WITHDRAW))).toBe('team_status_changed');
    // The compared update that found no row is the one write.
    expect(door.db.writes.map((w) => `${w.op} ${w.table}`)).toEqual(['update teams']);
    expectNothingWritten(door);
  });
});

describe('an Event that is over', () => {
  it('refuses a plain editor, before any write', async () => {
    const door = teamDoor({ teams: TAKEN_OUT(), eventStatus: 'completed' });
    expect(await refusalOf(door.press(WITHDRAW))).toBe('event_results_frozen');
    expect(door.db.writes).toEqual([]);
  });

  it('takes a super admin’s press', async () => {
    const door = teamDoor({ teams: TAKEN_OUT(), eventStatus: 'completed', superAdmin: true });
    expect(await door.press(WITHDRAW)).toEqual({
      outStatus: 'withdrawn',
      forfeited: 1,
      broughtBack: 0,
    });
    expect(boutAndStatusWrites(door.db).length).toBeGreaterThan(0);
  });
});

describe('forfeit rules that do not parse (Call 84 step 2b)', () => {
  it('refuse the press with forfeit_rules_invalid, before the status write', async () => {
    // The parse's own line (`ForfeitRules`), kept off the output and counted.
    const said = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const door = teamDoor({ teams: TAKEN_OUT(), rules: { reasons: 'not rules' } });
    expect(await refusalOf(door.press(WITHDRAW))).toBe('forfeit_rules_invalid');
    expect(door.db.writes).toEqual([]);
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();
  });
});
