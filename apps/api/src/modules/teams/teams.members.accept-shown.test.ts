/**
 * "Save and accept" accepts what the dialog showed, and nothing else (ruling 1080): the real
 * `replaceMembers` over the composition fixtures. "Accept as it is" goes through the same comparison
 * (`isAsShown`): `team-composition.accept.test.ts`.
 *
 * The story: each member of Marc's team Tournament is at most 1600. Nantes has Hugo, at 1700. Marc
 * saves, reads "above 1600: Hugo", and presses "Save and accept". Meanwhile something moved.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  asRead,
  bodyOf,
  frozen,
  NANTES,
  P,
  rejectionOf,
  setup,
  shown,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const AT_MOST_1600 = { kind: 'member_rating', max: 1600, unratedAs: 1000 };
const nantes = (ines: number, rules: unknown[] = [AT_MOST_1600]): World => ({
  tournament: { team_rules: rules },
  teams: [{ id: NANTES, size: 2, seats: ['hugo', 'ines'] }],
  ratings: [frozen(NANTES, 'hugo', 'longsword', 1700), frozen(NANTES, 'ines', 'longsword', ines)],
});
const HUGO_OVER = shown('member_rating', { max: 1600 }, [P.hugo]);

function saveAccepting(world: World) {
  const { db, teams } = setup(world);
  const body = asRead(world, NANTES, {
    ...bodyOf(2, ['hugo', 'ines']),
    captainPersonId: P.hugo,
    accept: [HUGO_OVER],
  });
  return { db, saved: teams.replaceMembers(T, NANTES, body, USER) };
}
const acceptsOf = (db: ReturnType<typeof setup>['db']) => db.rpc.mock.calls[0]?.[1]?.['p_accepts'];

describe('"Save and accept" and a finding that moved', () => {
  it('nothing moved: saved, and the acceptance rides with it', async () => {
    const { db, saved } = saveAccepting(nantes(1500));
    expect((await saved).composition?.verdict).toBe('accepted');
    expect(acceptsOf(db)).toMatchObject([{ kind: 'member_rating', status: 'breaks' }]);
  });

  it('Inès is over the same limit too: 409 with the finding of now, nothing written', async () => {
    const { db, saved } = saveAccepting(nantes(1650));
    const error = await rejectionOf(saved);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      reason: 'team_composition',
      findings: [{ kind: 'member_rating', numbers: { max: 1600 }, personIds: [P.hugo, P.ines] }],
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('the limit moved to 1650: 409 with the finding of now', async () => {
    const { db, saved } = saveAccepting(nantes(1500, [{ ...AT_MOST_1600, max: 1650 }]));
    expect((await rejectionOf(saved)) as ConflictException).toMatchObject({
      response: { reason: 'team_composition', findings: [{ numbers: { max: 1650 } }] },
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  // Marc must not read "This team breaks a team rule" when it breaks none.
  it.each([
    ['the rule was removed', [] as unknown[]],
    ['the limit was raised above Hugo', [{ ...AT_MOST_1600, max: 1800 }]],
  ])('%s: saved, and no acceptance is stored', async (_, rules) => {
    const { db, saved } = saveAccepting(nantes(1500, rules));
    await saved;
    expect(acceptsOf(db)).toEqual([]);
  });
});
