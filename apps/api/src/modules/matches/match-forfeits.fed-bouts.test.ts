import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { filtersFor, mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Ruling 1205. A forfeit on a bracket bout reads the bouts it feeds AFTER the forfeit and the
 * bout's completion are saved. Paul is injured in his quarter-final; the referee records it on
 * the pad's forfeit panel. If that read fails, the forfeit stands all the same: the failure is
 * reported and the door answers done. Thrown, it answered 500 over a saved forfeit, and the
 * panel's second press met "Match is already closed".
 *
 * The record's list of fed bouts may then be empty. Nothing trusts it: the take-back reads the
 * fed bouts again when it runs, so it still refuses over a fed bout already fought, and still
 * clears the sides the forfeit filled.
 */

const BRACKET_BOUT = {
  id: 'qf-1',
  phase_id: 'phase-1',
  pool_id: null,
  bracket_slot_id: 'slot-1',
  red_registration_id: 'reg-paul',
  blue_registration_id: 'reg-marc',
  red_score: 2,
  blue_score: 3,
  status: 'running',
  phases: { id: 'phase-1', type: 'single_elim', tournament_id: 'tournament-1', config_json: {} },
};

/** The forfeits service with the bracket's two answers and the completion owner as doubles. */
function forfeitsWith(db: unknown, fed: () => Promise<string[]>) {
  const bracketAdvance = {
    findDownstreamMatchIds: vi.fn(fed),
    clearDownstreamOf: vi.fn(async () => {}),
  };
  const completion = { onMatchCompleted: vi.fn(async () => {}) };
  const status = fighterStatusDouble();
  const service = new MatchForfeitsService(
    db as never,
    completion as never,
    undefined,
    bracketAdvance as never,
    undefined,
    undefined,
    status,
  );
  return { service, bracketAdvance, status };
}

describe('the forfeit door, when the read of the bouts it feeds fails (ruling 1205)', () => {
  it('answers done over the saved forfeit, and reports the failure once', async () => {
    quietDatabaseLog();
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    vi.mocked(captureApiException).mockClear();
    const db = mockSupabase({
      matches: { rows: [BRACKET_BOUT] },
      match_forfeits: { rows: [], returning: { id: 'forfeit-1' } },
      tournaments: {
        rows: [{ id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' }],
      },
      penalty_rulesets: {
        rows: [
          {
            id: 'pr-1',
            first_black_card_forfeit: 'match',
            second_black_card_forfeit: 'tournament',
            forfeit_rules: CLUB_START_FORFEIT_RULES,
          },
        ],
      },
      registrations: { rows: [{ id: 'reg-paul', status: 'checked_in' }] },
    });
    const fault = new OwnWordsError('the read of matches: no code');
    const { service, status } = forfeitsWith(db, () => Promise.reject(fault));

    const forfeit = await service.createForfeit('qf-1', {
      forfeitingRegistrationId: 'reg-paul',
      reason: 'injury',
      canContinue: false,
    });

    expect(forfeit).toMatchObject({ id: 'forfeit-1', downstream_match_ids: [] });
    expect(logged).toHaveBeenCalledWith(
      'After the forfeit of bout qf-1, the read of the bouts it feeds failed: the read of matches: no code',
    );
    expect(captureApiException).toHaveBeenCalledTimes(1);
    expect(captureApiException).toHaveBeenCalledWith(fault, { door: 'matches/forfeit' });
    // Every write after it still ran: the record keeps the bout's result, and the settle ran.
    expect(writesTo(db, 'match_forfeits').map((write) => Object.keys(write.row ?? {}))).toEqual([
      expect.arrayContaining(['match_id', 'reason']),
      expect.arrayContaining(['resulting_match_state']),
    ]);
    expect(status.calls).toHaveLength(1);
  });
});

describe('the take-back reads the bouts it feeds when it runs (ruling 1205)', () => {
  /** Paul's forfeit, its list of fed bouts left empty by a read that failed. */
  const seeded = (semi: Record<string, unknown>) =>
    mockSupabase({
      match_forfeits: {
        rows: [
          {
            id: 'forfeit-1',
            match_id: 'qf-1',
            forfeiting_registration_id: 'reg-paul',
            winner_registration_id: 'reg-marc',
            reason: 'injury',
            parent_forfeit_id: null,
            downstream_match_ids: [],
            voided_at: null,
            previous_match_state: { status: 'running', red_score: 2, blue_score: 3 },
          },
        ],
      },
      matches: {
        rows: [
          {
            id: 'qf-1',
            status: 'completed',
            locked_at: null,
            red_registration_id: 'reg-paul',
            blue_registration_id: 'reg-marc',
            winner_registration_id: 'reg-marc',
            end_reason: 'forfeit',
          },
          { id: 'sf-1', ...semi },
        ],
      },
    });

  it('still clears the sides it fed, and asks the fed bout whether it was fought', async () => {
    const db = seeded({ status: 'scheduled', started_at: null });
    const { service, bracketAdvance } = forfeitsWith(db, async () => ['sf-1']);

    await service.voidForfeit('forfeit-1');

    expect(filtersFor(db.from, 'matches', 'in')).toContainEqual(['id', ['sf-1']]);
    expect(bracketAdvance.clearDownstreamOf).toHaveBeenCalledWith('qf-1');
  });

  it('refuses over a fed bout already fought, and writes nothing', async () => {
    const db = seeded({ status: 'completed', started_at: '2026-11-30T10:00:00.000Z' });
    const { service, bracketAdvance } = forfeitsWith(db, async () => ['sf-1']);

    await expect(service.voidForfeit('forfeit-1')).rejects.toThrow(
      'Cannot void forfeit after a dependent match has started',
    );
    expect(bracketAdvance.clearDownstreamOf).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it('a blip on that read stops the take-back before any write: a 500 the pad asks again', async () => {
    quietDatabaseLog();
    const db = seeded({ status: 'scheduled', started_at: null });
    const fault = new OwnWordsError('the read of bracket_slots: no code');
    const { service } = forfeitsWith(db, () => Promise.reject(fault));

    await expect(service.voidForfeit('forfeit-1')).rejects.toBe(fault);
    expect(db.writes).toEqual([]);
  });
});
