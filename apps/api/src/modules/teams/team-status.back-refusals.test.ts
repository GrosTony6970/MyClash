/**
 * Bring back refused, and taken (slice 8, D4; Call 84 steps 2-6, ruling 1344), its audit line,
 * and the repair of a press cut short: Bring back, then Take out.
 */
import { ConflictException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queriedTables, writesTo } from '../../common/testing/supabase-chain';
import type * as MatchRuleset from '../phases/match-ruleset';
import type { SetTeamOutDto } from './dto/teams.dto';
import {
  answer,
  BACK,
  bout,
  BROUGHT_BACK,
  LYON,
  LYON_PARIS,
  LYON_PARIS_FORFEITED,
  LYON_SINCE,
  lyonRow,
  lyonsRecord,
  NO_OUT_OPPONENT,
  NOW,
  PARIS,
  teamDoor,
} from './team-status.fixtures';

// A bout put back to "not started" reads its Tournament's ruleset: that read has its own tests
// (`match-forfeits.service.restamp.test.ts`), so it answers a fixed one here.
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  tournamentOfBout: vi.fn(() => Promise.resolve('t-longsword')),
  matchRulesetForTournament: vi.fn(() => Promise.resolve({ match_rules_id: 'rules-longsword' })),
  restampAfterInsert: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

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

describe('the undo refused, and taken', () => {
  const stored = (status: 'withdrawn' | 'disqualified' | null, body: SetTeamOutDto) => {
    const door = teamDoor({ teams: [answer(lyonRow(status, status ? LYON_SINCE : null))] });
    return { door, refused: refusalOf(door.press(body)) };
  };

  it('a team already in: team_status_changed; nothing written, no follow, no audit', async () => {
    const { door, refused } = stored(null, BACK);
    expect(await refused).toBe('team_status_changed');
    expect(door.db.writes).toEqual([]);
    expect(queriedTables(door.db.from)).not.toContain('match_forfeits');
    expect(door.completion.onBoutPutBack).not.toHaveBeenCalled();
  });

  it('a team stored Disqualified, the list read Withdrawn: team_status_changed', async () => {
    const { door, refused } = stored('disqualified', BACK);
    expect(await refused).toBe('team_status_changed');
    expect(door.db.writes).toEqual([]);
  });

  it('an Event over: refused to an editor, taken from a super admin', async () => {
    const editor = teamDoor({ teams: BROUGHT_BACK(), eventStatus: 'completed' });
    expect(await refusalOf(editor.press(BACK))).toBe('event_results_frozen');
    expect(editor.db.writes).toEqual([]);

    const admin = teamDoor({ teams: BROUGHT_BACK(), eventStatus: 'completed', superAdmin: true });
    expect((await admin.press(BACK)).outStatus).toBeNull();
    expect(writesTo(admin.db, 'teams')).toHaveLength(1);
  });

  it('a Match of the team running does not refuse the undo (1344 names Withdraw only)', async () => {
    const { db, press } = teamDoor({
      teams: BROUGHT_BACK(),
      bouts: [bout('m-live', PARIS, LYON, { status: 'running' })],
      forfeits: [],
    });
    expect((await press(BACK)).outStatus).toBeNull();
    expect(writesTo(db, 'teams')).toHaveLength(1);
  });
});

describe('the audit line of the undo', () => {
  it('is written right after the status write: a follow that fails still leaves it', async () => {
    const { db, press } = teamDoor({
      teams: [
        answer(lyonRow('withdrawn', LYON_SINCE)),
        answer({ id: LYON, out_status: null, out_since: null }),
        { data: null, error: { code: '08006', message: 'connection failure' } }, // the re-read
      ],
      forfeits: [],
    });
    const quiet = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await expect(press(BACK)).rejects.toThrow('the read of teams');
    quiet.mockRestore();

    expect(writesTo(db, 'audit_log').map((w) => w.row)).toEqual([
      expect.objectContaining({
        payload_json: { team: 'Lyon Blades', from: 'withdrawn', to: null },
      }),
    ]);
  });

  it('is best effort: an insert that fails is said, and the press is taken', async () => {
    const said = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { press } = teamDoor({ teams: BROUGHT_BACK(), forfeits: [], auditFails: true });
    expect(await press(BACK)).toEqual({ outStatus: null, forfeited: 0, broughtBack: 0 });
    expect(said).toHaveBeenCalledTimes(1);
    expect(String(said.mock.calls[0]![0])).toContain('was not written');
    said.mockRestore();
  });
});

describe('the repair of a press cut short: Bring back, then Take out (Call 84 step 3)', () => {
  it('the undo gives back the forfeit; the new spell forfeits again and hands the Pool on once', async () => {
    // Lyon out, its status forfeit written, the Pool never handed on (the first send cut short).
    const back = teamDoor({
      teams: BROUGHT_BACK(NO_OUT_OPPONENT),
      bouts: [LYON_PARIS_FORFEITED],
      forfeits: [lyonsRecord()],
    });
    expect(await back.press(BACK)).toEqual({ outStatus: null, forfeited: 0, broughtBack: 1 });
    expect(writesTo(back.db, 'matches')[0]!.row).toMatchObject({ status: 'scheduled' });

    // Then Take out, over the Match as the undo left it.
    const out = teamDoor({
      teams: [
        answer(lyonRow()),
        answer({ id: LYON, out_status: 'withdrawn', out_since: NOW }),
        answer(lyonRow('withdrawn', NOW)),
      ],
      bouts: [LYON_PARIS],
      forfeits: [lyonsRecord({ voided_at: NOW, voided_by_return: true })],
    });
    expect(await out.press({ outStatus: 'withdrawn', expected: null })).toEqual({
      outStatus: 'withdrawn',
      forfeited: 1,
      broughtBack: 0,
    });
    expect(out.completion.onMatchCompleted.mock.calls).toEqual([['m-paris']]);
  });
});
