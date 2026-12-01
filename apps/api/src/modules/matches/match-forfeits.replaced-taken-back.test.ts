import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { selectsFor } from '../../common/testing/supabase-chain';
import type * as MatchRuleset from '../phases/match-ruleset';
import {
  CHLOES,
  door,
  ENDED,
  PAULS,
  rows,
  settled,
  touched,
  UNCLOSED,
} from './match-forfeits.replaced.fixtures';
import { refuseFirstUpdate } from './match-forfeits.team.fixtures';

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

// The seat landed, its close met a blip (reported, 201): Paul's record reads live, and he is no side
// of the bout. An API restart between the two leaves it with no stamp either.
describe('what is taken back of a record whose close failed', () => {
  const UNSTAMPED = { ...UNCLOSED, resulting_match_state: {} };

  it.each([
    ['waiting', UNCLOSED, { status: 'scheduled', red_score: 0, blue_score: 0 }],
    ['waiting, with no stamp', UNSTAMPED, { status: 'scheduled', red_score: 0, blue_score: 0 }],
    ['in play', UNCLOSED, {}],
    ['fought, with the stamp of a waiting bout', UNCLOSED, { ...ENDED, end_reason: 'points' }],
    ['fought, with no stamp', UNSTAMPED, { ...ENDED, end_reason: 'points' }],
  ])(
    'her bout %s: closed, voided, he is settled, her bout is left alone',
    async (_, record, bout) => {
      const opened = door([record], bout);

      await expect(opened.service.voidForfeit('forfeit-paul')).resolves.toMatchObject({
        cascaded_forfeit_count: 0,
      });

      expect(rows(opened, 'matches', 'update')).toEqual([]);
      expect(rows(opened, 'bracket_slots', 'update')).toEqual([]);
      // Closed before it is voided: a void of a live record stops the reserve's card sent again.
      expect(rows(opened, 'match_forfeits', 'update')).toEqual([
        { replaced_at: expect.any(String), updated_at: expect.any(String) },
        expect.objectContaining({ voided_at: expect.any(String) }),
      ]);
      expect(touched(opened)).toEqual(['forfeit-paul', 'forfeit-paul']);
      expect(opened.bracket.clearDownstreamOf).not.toHaveBeenCalled();
      expect(
        opened.status.calls.map(({ input }) => [input.registrationId, input.boutsPutBack]),
      ).toEqual([['reg-paul', undefined]]);
      expect(selectsFor(opened.db.from, 'matches')).toEqual([
        'locked_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id',
      ]);
    },
  );

  it('the close fails again: an error, and nothing is voided', async () => {
    const opened = door([UNCLOSED]);
    refuseFirstUpdate(opened.db, 'match_forfeits');

    await expect(opened.service.voidForfeit('forfeit-paul')).rejects.toThrow(
      'the write of match_forfeits',
    );

    expect(rows(opened, 'match_forfeits', 'update')).not.toContainEqual(
      expect.objectContaining({ voided_at: expect.anything() }),
    );
    expect(settled(opened)).toEqual([]);
  });

  it('a locked bout: refused, and nothing is written', async () => {
    const opened = door([UNCLOSED], { locked_at: '2026-11-30T12:00:00Z' });

    await expect(opened.service.voidForfeit('forfeit-paul')).rejects.toThrow('Match is locked');

    expect(opened.db.writes).toEqual([]);
  });

  it('a Fighter still on the bout, their record with no stamp, it fought since: voided, not closed', async () => {
    const opened = door([{ ...CHLOES, resulting_match_state: {} }], {
      ...ENDED,
      end_reason: 'points',
    });

    await opened.service.voidForfeit('forfeit-chloe');

    // `match-forfeits.fought-since.test.ts` has every case of it.
    expect(rows(opened, 'matches', 'update')).toEqual([]);
    expect(rows(opened, 'match_forfeits', 'update')).toEqual([
      expect.objectContaining({ voided_at: expect.any(String) }),
    ]);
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

  it.each([
    ['in play', {}],
    ['fought', { ...ENDED, end_reason: 'points' }],
  ])('one whose close failed, her bout %s: closed, so the form is beside it', async (_, bout) => {
    const opened = door([UNCLOSED], bout);

    await expect(opened.service.getActiveForfeit('match-1')).resolves.toMatchObject({
      id: 'forfeit-paul',
      replaced_at: UNCLOSED.updated_at,
    });
    expect(selectsFor(opened.db.from, 'matches')).toEqual([
      'locked_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id',
    ]);
  });

  it('a live one stays live: its Fighter is on the bout', async () => {
    await expect(door([CHLOES]).service.getActiveForfeit('match-1')).resolves.toMatchObject({
      id: 'forfeit-chloe',
      replaced_at: null,
    });
  });

  it('none, once it is voided', async () => {
    const voided = { ...PAULS, voided_at: '2026-11-30T12:00:00Z' };
    await expect(door([voided]).service.getActiveForfeit('match-1')).resolves.toBeNull();
  });
});
