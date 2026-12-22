/**
 * A stale roster save is refused (0342, ruling 1080): the real `replaceMembers` over the double of
 * the function, which refuses `team_changed` as the real one does.
 *
 * The story: Marc opens Lyon, a team of 3 with Anna and Ben. Meanwhile another organiser changes it.
 * Marc makes Anna the Captain and saves.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  asRead,
  bodyOf,
  bout,
  LYON,
  P,
  rejectionOf,
  setup,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const READ: World = { teams: [{ id: LYON, size: 3, seats: ['anna', 'ben'] }] };
/** Marc's save: Anna the Captain, over the roster he read. */
const MARC = { ...asRead(READ, LYON, bodyOf(3, ['anna', 'ben'])), captainPersonId: P.anna };
const CHANGED = {
  reason: 'team_changed',
  message: 'This team changed since it was read: read it again.',
  params: {},
};

const refusalOf = async (promise: Promise<unknown>) => {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
};
const membersOf = (saved: { members: { personId: string; captain: boolean }[] }) =>
  saved.members.map((member) => [member.personId, member.captain]);

describe('two saves from one read', () => {
  it('Ann adds Paul in reserve, Marc saves after her: refused, and Paul stays', async () => {
    const { teams } = setup(READ);
    const ann = asRead(READ, LYON, bodyOf(3, ['anna', 'ben'], ['paul']));
    await teams.replaceMembers(T, LYON, ann, USER);
    expect(await refusalOf(teams.replaceMembers(T, LYON, MARC, USER))).toEqual(CHANGED);
    const [lyon] = await teams.list(T, async () => true);
    expect(membersOf(lyon!)).toEqual([
      [P.anna, false],
      [P.ben, false],
      [P.paul, false],
    ]);
  });

  it('Marc reads Lyon again and saves: taken, Paul still there', async () => {
    const now: World = {
      teams: [{ id: LYON, size: 3, seats: ['anna', 'ben'], reserves: ['paul'] }],
    };
    const { teams } = setup(now);
    const again = asRead(now, LYON, bodyOf(3, ['anna', 'ben'], ['paul']));
    const saved = await teams.replaceMembers(T, LYON, { ...again, captainPersonId: P.anna }, USER);
    expect(membersOf(saved)).toEqual([
      [P.anna, true],
      [P.ben, false],
      [P.paul, false],
    ]);
  });

  it('the same save sent again after its answer was lost: taken', async () => {
    const { teams } = setup(READ);
    await teams.replaceMembers(T, LYON, MARC, USER);
    expect(membersOf(await teams.replaceMembers(T, LYON, MARC, USER))).toEqual([
      [P.anna, true],
      [P.ben, false],
    ]);
  });
});

// Ann made Lyon a team of 4, and it fought. Marc touched no size: he must learn that the team
// changed, not that "its size cannot change".
describe('a size changed since, once a bout has started', () => {
  const NOW: World = {
    teams: [{ id: LYON, size: 4, seats: ['anna', 'ben'] }],
    matches: [{ ...bout(LYON, 'completed'), started_at: '2026-12-01T10:00:00Z' }],
  };

  it('Marc sends back the size he read: team_changed, and nothing is asked of the database', async () => {
    const { db, teams } = setup(NOW);
    expect(await refusalOf(teams.replaceMembers(T, LYON, MARC, USER))).toEqual(CHANGED);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('Marc read the size of now and changes it: team_size_locked, as before', async () => {
    const { teams } = setup(NOW);
    const smaller = asRead(NOW, LYON, bodyOf(3, ['anna', 'ben']));
    expect(await refusalOf(teams.replaceMembers(T, LYON, smaller, USER))).toMatchObject({
      reason: 'team_size_locked',
    });
  });

  it('Marc read 3 and sends the 4 of now: the function compares, and refuses the stale roster', async () => {
    const { db, teams } = setup(NOW);
    const same = { ...asRead(READ, LYON, bodyOf(4, ['anna'])) };
    expect(await refusalOf(teams.replaceMembers(T, LYON, same, USER))).toEqual(CHANGED);
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });
});
