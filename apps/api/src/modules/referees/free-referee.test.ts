import { describe, expect, it } from 'vitest';
import type { RefereeCandidate } from '@myclash/rulesets/scheduling';
import {
  ANY_AVAILABILITY,
  type RefereeCommitment,
  type RefereeTarget,
} from '@myclash/rulesets/scheduling/referee-checker';
import { freeReferee, type FreeRefereeAsk } from './free-referee';

/**
 * Paul must leave the table of semi-final 1: who takes it? The best referee who is fully free, in the
 * role he leaves, and never somebody the checker would ask the organiser to confirm.
 */

const TEN = Date.parse('2026-12-13T10:00:00.000Z');
const at = (minutes: number, length = 10) => ({
  startMs: TEN + minutes * 60_000,
  endMs: TEN + (minutes + length) * 60_000,
});
const TABLE = 'arbitre_table';
const MAIN = 'arbitre_declarant';

const target = (over: Partial<RefereeTarget> = {}): Omit<RefereeTarget, 'role'> => ({
  scope: 'match',
  unitId: 'match-semi-1',
  poolId: null,
  groupId: null,
  matchIds: ['semi-1'],
  window: at(0),
  onTwoPistes: false,
  tournamentId: 't-1',
  day: '2026-12-13',
  slot: null,
  ...over,
});

const who = (personId: string, rating: number | null, role = TABLE): RefereeCandidate => ({
  personId,
  personName: personId,
  qualifications: [{ role, rating }],
});

const duty = (
  personId: string,
  unitId: string,
  window: ReturnType<typeof at>,
  over: Partial<Extract<RefereeCommitment, { kind: 'referee' }>> = {},
): RefereeCommitment => ({
  kind: 'referee',
  personId,
  unitId,
  poolId: null,
  matchId: `${unitId}-m`,
  role: TABLE,
  matchIds: [`${unitId}-m`],
  slot: null,
  day: '2026-12-13',
  window,
  label: unitId,
  ...over,
});

const ask = (
  over: Partial<FreeRefereeAsk> & { commitments?: RefereeCommitment[] } = {},
): string | null => {
  const { commitments = [], ...rest } = over;
  const byPerson = new Map<string, RefereeCommitment[]>();
  for (const c of commitments) byPerson.set(c.personId, [...(byPerson.get(c.personId) ?? []), c]);
  const found = freeReferee({
    target: target(),
    label: 'Sabre · Semi-final 1',
    role: TABLE,
    candidates: [who('maya', 5), who('tom', 3)],
    seated: new Set(),
    settings: { ratingBasedOrdering: true, workloadBalance: true },
    rules: {
      commitmentsByPerson: byPerson,
      availabilityOf: () => ANY_AVAILABILITY,
      switches: {
        ownPool: true,
        ownPoolSpan: true,
        twoRoles: true,
        attendWorkshop: true,
        restSlots: 0,
        maxBoutsPerDay: 0,
      },
    },
    elsewhere: [],
    ...rest,
  });
  return found?.personId ?? null;
};

describe('freeReferee', () => {
  it('takes the best rated one who is free', () => {
    expect(ask()).toBe('maya');
  });

  it('never takes one the organiser would have to confirm', () => {
    const attends: RefereeCommitment = {
      kind: 'attend',
      personId: 'maya',
      sessionId: 's-1',
      window: at(0),
      label: 'Messer',
    };
    expect(ask({ commitments: [attends] })).toBe('tom');
  });

  it('does not take someone already seated there, whatever her role', () => {
    expect(ask({ seated: new Set(['maya']) })).toBe('tom');
  });

  it('counts a duty elsewhere at that time as a clash', () => {
    expect(ask({ commitments: [duty('maya', 'match-other', at(5))] })).toBe('tom');
  });

  it('counts duties elsewhere in the workload', () => {
    const busy = ['u1', 'u2', 'u3'].map((poolId) => ({ poolId, role: TABLE, personId: 'maya' }));
    const even = [who('maya', 3), who('tom', 3)];
    expect(ask({ candidates: even, elsewhere: busy })).toBe('tom');
    expect(ask({ candidates: even })).toBe('maya');
  });

  it('fills the role that leaves, also when the person is better rated in another one', () => {
    const both: RefereeCandidate = {
      personId: 'zoe',
      personName: 'zoe',
      qualifications: [
        { role: MAIN, rating: 9 },
        { role: TABLE, rating: 4 },
      ],
    };
    expect(ask({ candidates: [who('max', 9, MAIN), both] })).toBe('zoe');
  });

  it('in a Pool staffed bout by bout, takes the referee of another of its bouts', () => {
    const bout = target({
      unitId: 'pool-1',
      poolId: 'pool-1',
      groupId: 'pool-1',
      matchIds: ['p1-m1'],
    });
    const sibling = duty('maya', 'pool-1', at(20), {
      poolId: 'pool-1',
      matchId: 'p1-m3',
      matchIds: ['p1-m3'],
    });
    expect(ask({ target: bout, commitments: [sibling] })).toBe('maya');
    // The same referee, at the same time on another piste: two places at once.
    const atOnce = { ...sibling, window: at(5) } as RefereeCommitment;
    expect(ask({ target: bout, commitments: [atOnce] })).toBe('tom');
  });

  it('answers null when nobody is free', () => {
    const commitments = ['maya', 'tom'].map((p) => duty(p, 'match-other', at(5)));
    expect(ask({ commitments })).toBeNull();
    expect(ask({ candidates: [] })).toBeNull();
  });
});
