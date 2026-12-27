import { describe, expect, it } from 'vitest';
import type {
  RefereeReason,
  RefereeReasonCode,
  RefereeTarget,
} from '@myclash/rulesets/scheduling/referee-checker';
import { levelOf } from '@myclash/rulesets/scheduling/referee-checker';
import { clashingDuties, type Arrival, type JudgedDuty } from './clashing-duties';

/**
 * Paul's name just entered bout `semi-1`. Which of his referee duties must he give up? Only a fight
 * takes one away: in the bout, in the Pool whose whole crew he is on, or anywhere at that time.
 */

const PAUL = 'paul';
const arrival = (...matchIds: string[]): Arrival[] => [
  { personId: PAUL, matchIds: new Set(matchIds), knownIn: new Set() },
];

/** His name entered these bouts again, the Pool's bouts written while he was in it (0317). */
const again = (...matchIds: string[]): Arrival[] => [
  { personId: PAUL, matchIds: new Set(matchIds), knownIn: new Set(matchIds) },
];

const target = (over: Partial<RefereeTarget> = {}): RefereeTarget => ({
  scope: 'match',
  unitId: 'unit-1',
  poolId: null,
  groupId: null,
  matchIds: ['bout-1'],
  window: null,
  onTwoPistes: false,
  role: 'arbitre_table',
  tournamentId: 't-1',
  day: null,
  slot: null,
  ...over,
});

const reason = (
  code: RefereeReasonCode,
  id = 'x',
  label = 'x',
  kind: NonNullable<RefereeReason['against']>['kind'] = 'match',
): RefereeReason => ({
  code,
  level: levelOf(code),
  against: { kind, id, label },
  confirmed: false,
});

const duty = (over: Partial<JudgedDuty> = {}, reasons: RefereeReason[] = []): JudgedDuty => ({
  rowIds: ['row-1'],
  personId: PAUL,
  fights: new Set(['semi-1', 'b1', 'b2']),
  target: target(),
  verdict: { level: reasons.length ? 'impossible' : 'fine', reasons },
  stored: [],
  progress: 'waiting',
  ...over,
});

/** The crew of the whole of Pool 2, whose bouts are b1 and b2. */
const poolCrew = (over: Partial<JudgedDuty> = {}, reasons: RefereeReason[] = []) =>
  duty(
    {
      target: target({
        scope: 'pool',
        poolId: 'pool-2',
        groupId: 'pool-2',
        matchIds: ['b1', 'b2'],
      }),
      ...over,
    },
    reasons,
  );
const ownPool = reason('own_pool', 'pool-2', 'Sabre · Pool 2', 'pool');

const causes = (duties: JudgedDuty[], arrivals: Arrival[]) =>
  clashingDuties(duties, arrivals).map((d) => d.cause);

describe('clashingDuties', () => {
  it('takes the duty on a bout the name entered', () => {
    expect(causes([duty({ target: target({ matchIds: ['semi-1'] }) })], arrival('semi-1'))).toEqual(
      ['fights-in-it'],
    );
  });

  it('takes the crew of a whole Pool one of those bouts is in', () => {
    expect(causes([poolCrew({}, [ownPool])], arrival('b2'))).toEqual(['fights-in-it']);
  });

  it('takes it with the own-Pool switch off too: that switch lets a person choose, not a draw', () => {
    expect(causes([poolCrew()], arrival('b2'))).toEqual(['fights-in-it']);
  });

  it('leaves a crew the organiser confirmed over "own Pool" for this Pool', () => {
    // Every bout of the Pool was made again by a seat edit, so every member's name "arrives" again.
    const stored = [{ code: 'own_pool' as const, label: 'Sabre · Pool 2' }];
    expect(causes([poolCrew({ stored }, [ownPool])], arrival('b1', 'b2'))).toEqual([]);
  });

  it('leaves the crew of a Pool he was already in, its bouts written again ("leave Maya there")', () => {
    // The own-Pool switch is off: nothing was confirmed. Somebody else was seated in his Pool.
    expect(causes([poolCrew()], again('b1', 'b2'))).toEqual([]);
  });

  it('takes it when one bout of them is new to him, as a draw into his Pool is', () => {
    const [mixed] = again('b1');
    const arrivals = [{ ...mixed!, matchIds: new Set(['b1', 'b2']) }];
    expect(causes([poolCrew()], arrivals)).toEqual(['fights-in-it']);
  });

  it('takes his own bout, written again or not: hard rule 8', () => {
    expect(causes([duty({ target: target({ matchIds: ['b2'] }) })], again('b2'))).toEqual([
      'fights-in-it',
    ]);
  });

  it('leaves it after the Pool or the Tournament was renamed: the confirm is for this row', async () => {
    const stored = [{ code: 'own_pool' as const, label: 'Sabre · Pool 2, as it was called' }];
    expect(causes([poolCrew({ stored }, [ownPool])], arrival('b2'))).toEqual([]);
  });

  it('leaves a duty when the board no longer shows her in the bout: corrected during the check', () => {
    const at = target({ matchIds: ['semi-1'] });
    expect(causes([duty({ target: at, fights: new Set() })], arrival('semi-1'))).toEqual([]);
    expect(causes([poolCrew({ fights: new Set(['b1']) })], arrival('b2'))).toEqual([]);
  });

  it('a confirmed own Pool still goes when a bout of it clashes by its own time elsewhere', () => {
    const stored = [{ code: 'own_pool' as const, label: 'Sabre · Pool 2' }];
    const reasons = [ownPool, reason('fights_overlap', 'elsewhere')];
    expect(causes([poolCrew({ stored }, reasons)], arrival('b2', 'elsewhere'))).toEqual([
      'fights-then',
    ]);
  });

  it('takes a duty anywhere at the time of a bout the name entered', () => {
    expect(causes([duty({}, [reason('fights_overlap', 'semi-1')])], arrival('semi-1'))).toEqual([
      'fights-then',
    ]);
  });

  it('leaves a clash with another of her bouts: the organiser may have accepted it', () => {
    expect(causes([duty({}, [reason('fights_overlap', 'old-bout')])], arrival('semi-1'))).toEqual(
      [],
    );
  });

  it.each([
    'outside_availability',
    'teaches_overlap',
    'referees_overlap',
    'attends_overlap',
    'own_pool_span',
    'two_roles',
    'rest',
    'cap',
  ] as const)('leaves a duty whose problem is %s', (code) => {
    expect(causes([duty({}, [reason(code, 'semi-1')])], arrival('semi-1'))).toEqual([]);
  });

  it("leaves another person's duty", () => {
    const hers = duty({ personId: 'maya', target: target({ matchIds: ['semi-1'] }) });
    expect(causes([hers], arrival('semi-1'))).toEqual([]);
  });

  it('leaves a duty that is over, and says which one has started', () => {
    const at = target({ matchIds: ['semi-1'] });
    const reasons = [reason('fights_overlap', 'semi-1')];
    const found = clashingDuties(
      [
        duty({ rowIds: ['over'], progress: 'over' }, reasons),
        duty({ rowIds: ['started'], progress: 'started' }, reasons),
        duty({ rowIds: ['waiting'], target: at }),
      ],
      arrival('semi-1'),
    );
    expect(found.map((d) => [d.rowIds, d.progress, d.cause])).toEqual([
      [['started'], 'started', 'fights-then'],
      [['waiting'], 'waiting', 'fights-in-it'],
    ]);
  });
});
