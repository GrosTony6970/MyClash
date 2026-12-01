import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import type * as MatchRuleset from '../phases/match-ruleset';
import {
  CHLOES,
  door,
  ENDED,
  PAULS,
  rows,
  settled,
  touched,
} from './match-forfeits.replaced.fixtures';

// A bout put back to "not started" reads its Tournament's ruleset: that read has its own tests.
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  tournamentOfBout: vi.fn(() => Promise.resolve('tournament-1')),
  matchRulesetForTournament: vi.fn(() => Promise.resolve({ match_rules_id: 'rules-1' })),
  restampAfterInsert: vi.fn(() => Promise.resolve()),
}));

/**
 * Ruling 1215: what is taken back on a reserve's bout, and the record the organiser reads there.
 */

beforeEach(() => {
  quietDatabaseLog();
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('what is taken back', () => {
  it('the reserve’s forfeit: her bout is put back as it was, and Paul’s record stands', async () => {
    const opened = door([PAULS, CHLOES], ENDED);

    await opened.service.voidForfeit('forfeit-chloe');

    expect(touched(opened)).toEqual(['forfeit-chloe']);
    const [putBack] = rows(opened, 'matches', 'update');
    expect(putBack).toMatchObject({ status: 'paused', red_score: 1, winner_registration_id: null });
    // Her name stays: the put-back writes no side.
    expect(putBack).not.toHaveProperty('red_registration_id');
    expect(
      opened.status.calls.map(({ input }) => [input.registrationId, input.boutsPutBack]),
    ).toEqual([['reg-chloe', ['match-1']]]);
  });

  it.each([
    ['waiting', { status: 'scheduled' }],
    ['in play', {}],
    ['fought to its end', { ...ENDED, end_reason: 'points' }],
    ['ended by her own forfeit', ENDED],
  ])(
    'Paul’s closed forfeit, her bout %s: he is settled, her bout is left alone',
    async (_, bout) => {
      const opened = door([PAULS, CHLOES], bout);

      await expect(opened.service.voidForfeit('forfeit-paul')).resolves.toMatchObject({
        cascaded_forfeit_count: 0,
      });

      expect(rows(opened, 'matches', 'update')).toEqual([]);
      expect(rows(opened, 'bracket_slots', 'update')).toEqual([]);
      expect(touched(opened)).toEqual(['forfeit-paul']);
      expect(opened.bracket.findDownstreamMatchIds).not.toHaveBeenCalled();
      expect(opened.bracket.clearDownstreamOf).not.toHaveBeenCalled();
      expect(
        opened.status.calls.map(({ input }) => [input.registrationId, input.boutsPutBack]),
      ).toEqual([['reg-paul', undefined]]);
    },
  );

  it('Paul’s closed forfeit, by a card whose door settles: voided, not settled here', async () => {
    const opened = door();

    await opened.service.voidForfeit('forfeit-paul', {}, { settledByCaller: true });

    expect(touched(opened)).toEqual(['forfeit-paul']);
    expect(settled(opened)).toEqual([]);
  });

  it('Paul’s closed forfeit sent again: settled, no bout put back, refused', async () => {
    const opened = door([{ ...PAULS, voided_at: '2026-11-30T12:00:00Z' }]);

    await expect(opened.service.voidForfeit('forfeit-paul')).rejects.toThrow('already voided');

    expect(opened.status.calls.map(({ input }) => input.boutsPutBack)).toEqual([undefined]);
  });

  it('Paul’s closed forfeit on a locked bout: refused, as any take-back', async () => {
    const opened = door([PAULS], { locked_at: '2026-11-30T12:00:00Z' });

    await expect(opened.service.voidForfeit('forfeit-paul')).rejects.toThrow();

    expect(opened.db.writes).toEqual([]);
  });
});

describe('the record the organiser reads on the bout', () => {
  it.each([
    ['the live one', [PAULS, CHLOES], 'forfeit-chloe'],
    ['the closed one, with no live one', [PAULS], 'forfeit-paul'],
    [
      'the last closed one',
      [PAULS, { ...CHLOES, replaced_at: '2026-11-30T12:00:00Z' }],
      'forfeit-chloe',
    ],
  ])('%s', async (_, forfeits, id) => {
    await expect(door(forfeits).service.getActiveForfeit('match-1')).resolves.toMatchObject({
      id,
      cascade: { role: 'standalone', childCount: 0, parentActive: false },
    });
  });

  it('none, once it is voided', async () => {
    const voided = { ...PAULS, voided_at: '2026-11-30T12:00:00Z' };
    await expect(door([voided]).service.getActiveForfeit('match-1')).resolves.toBeNull();
  });
});
