/**
 * A team's size is locked once a Match of it was fought (slice S9, task 3): the rows below are how a
 * Match ends. The story: Paris goes home and its Matches are forfeited. Lyon, who has not fought, may
 * still go from 4 to 3 Fighters.
 */
import type { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { isTeamSizeLocked } from './team-size-lock';
import {
  asRead,
  bodyOf,
  bout,
  LYON,
  OTHER,
  rejectionOf,
  rosterRead,
  setup,
  shown,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const STARTED = '2026-12-12T09:00:00Z';
const lyon: World['teams'] = [{ id: LYON, size: 4, seats: ['anna', 'ben', 'chloe'] }];
const world = (match: Record<string, unknown>, rules: unknown[] = []): World => ({
  tournament: { team_rules: rules },
  teams: lyon,
  matches: [match],
});
const ended = (end_reason: string | null, started_at: string | null) => ({
  ...bout(LYON, 'completed'),
  end_reason,
  started_at,
});
const locked = (match: Record<string, unknown>) =>
  isTeamSizeLocked(setup(world(match)).db.service as never, LYON);

describe('whether a Match locks the size of its teams', () => {
  it.each([
    ['the clock’s End after a Start', ended('time_limit', STARTED), true],
    ['the closing hit after a Start', ended('first_to_points', STARTED), true],
    ['a score typed by hand, no Start', ended('first_to_points', null), true],
    ['a score typed by hand, no Start and no end reason', ended(null, null), true],
    ['a forfeit before any Start', ended('forfeit', null), false],
    ['a black card before any Start', ended('black_card', null), false],
    ['a forfeit after a Start', ended('forfeit', STARTED), true],
    ['a black card after a Start', ended('black_card', STARTED), true],
    ['an override: a result put by hand', ended('override', null), true],
    ['a Match running', { ...bout(LYON, 'running'), end_reason: null, started_at: STARTED }, true],
    ['a Match paused', { ...bout(LYON, 'paused'), end_reason: null, started_at: STARTED }, true],
    ['a Match scheduled', { ...bout(LYON, 'scheduled'), end_reason: null }, false],
    ['a voided Match that ran', { ...bout(LYON, 'voided'), started_at: STARTED }, false],
    ['another team’s Match', { ...bout(OTHER, 'completed'), started_at: STARTED }, false],
  ])('%s', async (_, match, answer) => {
    expect(await locked(match)).toBe(answer);
  });

  it('asks one row, the null end reason by name', async () => {
    const { db } = setup(world(ended('forfeit', null)));
    await isTeamSizeLocked(db.service as never, LYON);
    expect(selectsFor(db.from, 'matches')).toEqual(['id']);
    expect(filtersFor(db.from, 'matches', 'in')).toEqual([
      ['status', ['running', 'paused', 'completed']],
    ]);
    expect(filtersFor(db.from, 'matches', 'or')).toEqual([
      [`red_team_id.eq.${LYON},blue_team_id.eq.${LYON}`],
      [
        'status.neq.completed,started_at.not.is.null,end_reason.is.null,' +
          'end_reason.not.in.(forfeit,black_card)',
      ],
    ]);
    expect(filtersFor(db.from, 'matches', 'limit')).toEqual([[1]]);
  });
});

describe('the opponent goes home', () => {
  const FORFEITED = ended('forfeit', null);

  it('Lyon goes from 4 to 3', async () => {
    const now = world(FORFEITED);
    const { teams } = setup(now);
    const smaller = asRead(now, LYON, bodyOf(3, ['anna', 'ben', 'chloe']));
    expect((await teams.replaceMembers(T, LYON, smaller, USER)).size).toBe(3);
  });

  // Nobody fought, so the size is changed, not accepted.
  it('a size rule Lyon breaks may not be accepted yet', async () => {
    const now = world(FORFEITED, [{ kind: 'size', min: 3, max: 3 }]);
    const { composition } = setup(now);
    const size = shown('size', { size: 4, min: 3, max: 3 });
    const sent = { findings: [size], expected: rosterRead(now, LYON) };
    const error = await rejectionOf(composition.accept(T, LYON, sent, USER));
    expect((error as ConflictException).getResponse()).toMatchObject({
      reason: 'team_rule_not_acceptable',
    });
  });
});
