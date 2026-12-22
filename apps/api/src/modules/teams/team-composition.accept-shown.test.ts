/**
 * "Accept as it is" accepts the finding the organiser was shown, and nothing else (ruling 1080). The real
 * `TeamCompositionService` over seeded tables; the save's door is `teams.members.accept-shown.test.ts`.
 */
import type { ShownFinding } from '@myclash/types/team-rules';
import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import {
  frozen,
  LYON,
  NANTES,
  P,
  rejectionOf,
  setup,
  shown,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

function accept(world: World, findings: ShownFinding[], tournamentId = T, team = LYON) {
  const { db, composition } = setup(world);
  return { db, accepted: composition.accept(tournamentId, team, findings, USER) };
}

async function conflictOf(promise: Promise<unknown>) {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}

function expectNothingWritten(db: ReturnType<typeof setup>['db']) {
  expect(writesTo(db, 'team_rule_exceptions')).toEqual([]);
  expect(writesTo(db, 'audit_log')).toEqual([]);
}

/** Lyon of 3, all rated: 1600 + 1550 + 1500 = 4650 over the cap of 4500. */
const LYON_OVER: World = {
  tournament: { team_rules: [{ kind: 'team_rating_total', max: 4500, unratedAs: 1000 }] },
  teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe', 'ben'] }],
  ratings: [
    frozen(LYON, 'anna', 'longsword', 1600),
    frozen(LYON, 'chloe', 'longsword', 1550),
    frozen(LYON, 'ben', 'longsword', 1500),
  ],
};

// Ruling 1080: Marc's yes accepts what his screen showed, and nothing else.
describe('a finding that is not the one shown', () => {
  /** Each member at most 1600: only Marc's rating is over it, then Rose's too. */
  const AT_MOST_1600 = { kind: 'member_rating', max: 1600, unratedAs: 1000 };
  const nantes = (ines: number): World => ({
    tournament: { team_rules: [AT_MOST_1600] },
    teams: [{ id: NANTES, size: 2, seats: ['hugo', 'ines'] }],
    ratings: [frozen(NANTES, 'hugo', 'longsword', 1700), frozen(NANTES, 'ines', 'longsword', ines)],
  });
  const HUGO_OVER = shown('member_rating', { max: 1600 }, [P.hugo]);
  const CHANGED = {
    reason: 'team_finding_changed',
    message: 'This rule no longer says what was shown: read the team again.',
  };

  it('the same limit, another person over it: 409, nothing written', async () => {
    const { db, accepted } = accept(nantes(1650), [HUGO_OVER], T, NANTES);
    expect(await conflictOf(accepted)).toEqual({ ...CHANGED, kind: 'member_rating' });
    expectNothingWritten(db);
  });

  it('the finding as shown: accepted, its people in any order', async () => {
    const one = accept(nantes(1500), [HUGO_OVER], T, NANTES);
    expect((await one.accepted).composition?.verdict).toBe('accepted');
    const both = shown('member_rating', { max: 1600 }, [P.ines, P.hugo]);
    const two = accept(nantes(1650), [both], T, NANTES);
    expect((await two.accepted).composition?.verdict).toBe('accepted');
  });

  it.each([
    ['another number', { total: 4600, max: 4500, count: 3 }],
    ['a number more', { total: 4650, max: 4500, count: 3, min: 1 }],
    ['a number less', { total: 4650, max: 4500 }],
  ])('%s: 409, nothing written', async (_, numbers) => {
    const { db, accepted } = accept(LYON_OVER, [shown('team_rating_total', numbers)]);
    expect(await conflictOf(accepted)).toEqual({ ...CHANGED, kind: 'team_rating_total' });
    expectNothingWritten(db);
  });

  // No door sends who has no known gender: the women rule is compared on its count.
  it('a women rule that names a member not known: accepted with nobody sent', async () => {
    const world: World = {
      tournament: { team_rules: [{ kind: 'women', min: 1 }] },
      teams: [{ id: NANTES, size: 1, seats: ['hugo'] }],
    };
    const asked = shown('women', { count: 0, min: 1 }, [], 'missing');
    const { accepted } = accept(world, [asked], T, NANTES);
    expect((await accepted).composition?.verdict).toBe('accepted');
  });
});
