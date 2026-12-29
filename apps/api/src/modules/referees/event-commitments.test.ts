import { describe, expect, it } from 'vitest';
import type { AssignmentBoardPool } from './assignment-board.service';
import {
  assignmentTarget,
  boutTarget,
  boardClock,
  buildCommitments,
  dutyOn,
  slatePools,
  switchesOf,
  unitIndex,
  unitTarget,
} from './event-commitments';
import type { CommitmentInputs } from './block-commitments';

const at = (hhmm: string) => `2026-10-03T${hhmm}:00.000Z`;
const ms = (hhmm: string) => Date.parse(at(hhmm));

function bout(id: string, start: string | null, red: string, blue: string, minutes = 10) {
  return {
    id,
    scheduledAt: start ? at(start) : null,
    durationMinutes: minutes,
    liceId: 'l1',
    redRegistrationId: red,
    blueRegistrationId: blue,
  };
}

function unit(
  over: Partial<AssignmentBoardPool> & Pick<AssignmentBoardPool, 'id' | 'matches'>,
): AssignmentBoardPool {
  const starts = over.matches.map((m) => m.scheduledAt).filter((s): s is string => s !== null);
  return {
    name: over.id,
    tournamentId: 't-ls',
    tournamentName: 'Longsword',
    liceId: 'l1',
    scheduledStart: starts.sort()[0] ?? null,
    scheduledEnd: null,
    kind: 'pool',
    members: [],
    roleSlots: [],
    ...over,
  };
}

// Pool A 10:00–10:20: Léa (reg-lea) v Paul, then Paul v Marc. Léa is on the roster.
const poolA = unit({
  id: 'pool-a',
  name: 'A',
  members: [
    {
      sideId: 'reg-lea',
      registrationId: 'reg-lea',
      personId: 'lea',
      personName: 'Léa',
      clubLabel: null,
      kind: 'individual',
      colour: null,
      logoUrl: null,
    },
  ],
  matches: [
    bout('a1', '10:00', 'reg-lea', 'reg-paul'),
    bout('a2', '10:10', 'reg-paul', 'reg-marc'),
  ],
});
// Swiss round 3 on two pistes, 10:00 and 10:05.
const swissP1 = unit({
  id: 'swiss-r3-l1',
  name: 'LSW-S3',
  kind: 'swiss',
  swissRoundId: 'r3',
  matchIds: ['s1'],
  members: [],
  matches: [bout('s1', '10:00', 'reg-ann', 'reg-bob')],
});
const swissP2 = unit({
  id: 'swiss-r3-l2',
  name: 'LSW-S3',
  kind: 'swiss',
  swissRoundId: 'r3',
  matchIds: ['s2'],
  members: [],
  matches: [bout('s2', '10:05', 'reg-cat', 'reg-dan')],
});
const final = unit({
  id: 'match-f1',
  name: 'LSW-B-F-M1',
  kind: 'finals',
  matchIds: ['f1'],
  matches: [bout('f1', null, 'reg-ann', 'reg-cat')],
});

const people = new Map([
  ['reg-lea', 'lea'],
  ['reg-paul', 'paul'],
  ['reg-marc', 'marc'],
  ['reg-ann', 'ann'],
  ['reg-bob', 'bob'],
  ['reg-cat', 'cat'],
  ['reg-dan', 'dan'],
]);

const day = (iso: string) => iso.slice(0, 10);
// Day 0 starts at 10:00 (Pool A, Swiss piste 1) and 10:05 (Swiss piste 2): two slots.
const clock = boardClock([poolA, swissP1, swissP2, final], day);

const inputs = (over: Partial<CommitmentInputs> = {}): CommitmentInputs => ({
  units: [poolA, swissP1, swissP2, final],
  clock,
  personIdByRegistration: people,
  personIdsByTeam: new Map(),
  assignments: [],
  sessions: [],
  poolBars: new Map(),
  ...over,
});

describe('buildCommitments', () => {
  it('gives each fighter each bout, with its window and its group', () => {
    const fights = buildCommitments(inputs()).filter((c) => c.kind === 'fight');
    expect(fights.find((c) => c.personId === 'lea')).toEqual({
      kind: 'fight',
      personId: 'lea',
      matchId: 'a1',
      groupId: 'pool-a',
      window: { startMs: ms('10:00'), endMs: ms('10:10') },
      label: 'Longsword · A',
    });
    // A Swiss bout's group is its Swiss phase (operator, 2026-11-23; it was the round).
    expect(fights.find((c) => c.personId === 'ann' && c.matchId === 's1')).toMatchObject({
      groupId: 'swiss:t-ls',
    });
    // An unplaced bracket bout is still a fight, with no window; its block is the bracket.
    expect(fights.find((c) => c.matchId === 'f1')).toMatchObject({
      window: null,
      groupId: 'elim:t-ls',
    });
  });

  it('gives each person the hull of every group they fight in, across its units', () => {
    const groups = buildCommitments(inputs()).filter((c) => c.kind === 'fight-pool');
    expect(
      groups
        .filter((c) => c.groupId === 'pool-a')
        .map((c) => c.personId)
        .sort(),
    ).toEqual(['lea', 'marc', 'paul']);
    expect(groups.find((c) => c.groupId === 'pool-a')!.window).toEqual({
      startMs: ms('10:00'),
      endMs: ms('10:20'),
    });
    // The Swiss phase spans both pistes: 10:00 to 10:15, named by its Tournament.
    expect(groups.find((c) => c.personId === 'dan')).toEqual({
      kind: 'fight-pool',
      personId: 'dan',
      groupId: 'swiss:t-ls',
      window: { startMs: ms('10:00'), endMs: ms('10:15') },
      label: 'Longsword',
    });
  });

  /**
   * Paul's Longsword bracket (operator, 2026-11-23): its first bout at 14:00 (Ann v Bob), his
   * quarter-final at 14:30, the bronze at 16:00 and the Final at 17:00, ten minutes each. He is
   * busy from 14:00 until he is out; still in, to 17:10.
   */
  describe('a bracket, from its start until the fighter is out', () => {
    const bracketBout = (
      id: string,
      start: string,
      red: string | null,
      blue: string | null,
      result: { status: string; winnerRegistrationId: string | null } = {
        status: 'scheduled',
        winnerRegistrationId: null,
      },
    ) => ({ ...bout(id, start, red as string, blue as string), ...result });
    const bracketUnit = (
      id: string,
      kind: 'bracket' | 'finals',
      b: ReturnType<typeof bracketBout>,
    ) => unit({ id, kind, matchIds: [b.id], matches: [b] });
    const spanOfPaul = (units: AssignmentBoardPool[]) =>
      buildCommitments(inputs({ units })).find(
        (c) => c.kind === 'fight-pool' && c.personId === 'paul',
      );
    const first = bracketUnit('r1', 'bracket', bracketBout('r1', '14:00', 'reg-ann', 'reg-bob'));
    const final = bracketUnit('f', 'finals', bracketBout('f', '17:00', null, null));

    it('holds him from the bracket start, before his own first bout, to its end while he is in', () => {
      const quarter = bracketUnit(
        'qf',
        'bracket',
        bracketBout('qf', '14:30', 'reg-paul', 'reg-dan'),
      );
      expect(spanOfPaul([first, quarter, final])).toEqual({
        kind: 'fight-pool',
        personId: 'paul',
        groupId: 'elim:t-ls',
        window: { startMs: ms('14:00'), endMs: ms('17:10') },
        label: 'Longsword',
      });
    });

    it('frees him at the end of the bout that put him out', () => {
      const lost = { status: 'completed', winnerRegistrationId: 'reg-dan' };
      const quarter = bracketUnit(
        'qf',
        'bracket',
        bracketBout('qf', '14:30', 'reg-paul', 'reg-dan', lost),
      );
      expect(spanOfPaul([first, quarter, final])?.window).toEqual({
        startMs: ms('14:00'),
        endMs: ms('14:40'),
      });
    });

    it('keeps him while a bout of his is left: the bronze after a lost semi-final', () => {
      const lost = { status: 'completed', winnerRegistrationId: 'reg-dan' };
      const semi = bracketUnit(
        'sf',
        'bracket',
        bracketBout('sf', '14:30', 'reg-paul', 'reg-dan', lost),
      );
      const bronze = bracketUnit('b', 'finals', bracketBout('b', '16:00', 'reg-paul', 'reg-marc'));
      expect(spanOfPaul([first, semi, bronze, final])?.window?.endMs).toBe(ms('17:10'));
    });

    it('never makes the bracket his own group: a target in it has no group', () => {
      expect(unitTarget(final, 'decl', clock).groupId).toBeNull();
    });
  });

  it('holds a Swiss fighter for the whole phase, across its rounds', () => {
    const round4 = unit({
      id: 'swiss-r4-l1',
      name: 'LSW-S4',
      kind: 'swiss',
      swissRoundId: 'r4',
      matchIds: ['s9'],
      members: [],
      matches: [bout('s9', '13:00', 'reg-dan', 'reg-ann')],
    });
    const spans = buildCommitments(inputs({ units: [swissP1, swissP2, round4] })).filter(
      (c) => c.kind === 'fight-pool' && c.personId === 'dan',
    );
    // One span, round 3 at 10:00 to round 4's end at 13:10 — the hours between included.
    expect(spans).toEqual([
      {
        kind: 'fight-pool',
        personId: 'dan',
        groupId: 'swiss:t-ls',
        window: { startMs: ms('10:00'), endMs: ms('13:10') },
        label: 'Longsword',
      },
    ]);
  });

  it('counts a roster member with no bout wired yet as in the Pool', () => {
    const early = unit({
      id: 'pool-z',
      members: [
        {
          sideId: 'reg-zoe',
          registrationId: 'reg-zoe',
          personId: 'zoe',
          personName: 'Zoé',
          clubLabel: null,
          kind: 'individual',
          colour: null,
          logoUrl: null,
        },
      ],
      matches: [bout('z1', '12:00', 'reg-x', 'reg-y')],
    });
    const groups = buildCommitments(inputs({ units: [early] })).filter(
      (c) => c.kind === 'fight-pool',
    );
    expect(groups.map((c) => c.personId)).toEqual(['zoe']);
  });

  it('windows a Pool-scoped duty on the hull and a Match-scoped one on its bout, with bouts, day and slot', () => {
    const duties = buildCommitments(
      inputs({
        assignments: [
          { id: 'r1', person_id: 'marc', pool_id: 'pool-a', match_id: null, role: 'decl' },
          { id: 'r2', person_id: 'lea', pool_id: null, match_id: 'a2', role: 'table' },
          { id: 'r3', person_id: 'lea', pool_id: null, match_id: 's2', role: 'decl' },
          { id: 'r4', person_id: 'lea', pool_id: null, match_id: 'gone', role: 'decl' },
          { id: 'r5', person_id: 'lea', pool_id: 'pool-a', match_id: null, role: null },
        ],
      }),
    ).filter((c) => c.kind === 'referee');
    expect(duties).toEqual([
      {
        kind: 'referee',
        personId: 'marc',
        unitId: 'pool-a',
        poolId: 'pool-a',
        matchId: null,
        role: 'decl',
        matchIds: ['a1', 'a2'],
        slot: 0,
        day: '2026-10-03',
        window: { startMs: ms('10:00'), endMs: ms('10:20') },
        label: 'Longsword · A',
      },
      {
        kind: 'referee',
        personId: 'lea',
        unitId: 'pool-a',
        poolId: 'pool-a',
        matchId: 'a2',
        role: 'table',
        matchIds: ['a2'],
        slot: 0,
        day: '2026-10-03',
        window: { startMs: ms('10:10'), endMs: ms('10:20') },
        label: 'Longsword · A',
      },
      {
        kind: 'referee',
        personId: 'lea',
        unitId: 'swiss-r3-l2',
        poolId: null,
        matchId: 's2',
        role: 'decl',
        matchIds: ['s2'],
        slot: 1,
        day: '2026-10-03',
        window: { startMs: ms('10:05'), endMs: ms('10:15') },
        label: 'Longsword · LSW-S3',
      },
    ]);
  });

  it('turns Workshop sessions into teach and attend, untimed ones with no window', () => {
    const sessions = [
      {
        sessionId: 's-cut',
        title: 'Cutting 101',
        startsAt: at('12:00'),
        endsAt: at('13:00'),
        instructorIds: ['marc'],
        uncheckedInstructors: [],
        attendeeIds: ['lea'],
      },
      {
        sessionId: 's-tbd',
        title: 'Later',
        startsAt: null,
        endsAt: at('15:00'),
        instructorIds: ['paul'],
        uncheckedInstructors: [],
        attendeeIds: [],
      },
    ];
    const workshop = buildCommitments(inputs({ units: [], sessions }));
    expect(workshop).toEqual([
      {
        kind: 'teach',
        personId: 'marc',
        sessionId: 's-cut',
        window: { startMs: ms('12:00'), endMs: ms('13:00') },
        label: 'Cutting 101',
      },
      {
        kind: 'attend',
        personId: 'lea',
        sessionId: 's-cut',
        window: { startMs: ms('12:00'), endMs: ms('13:00') },
        label: 'Cutting 101',
      },
      { kind: 'teach', personId: 'paul', sessionId: 's-tbd', window: null, label: 'Later' },
    ]);
  });
});

/**
 * Team Longsword (ruling 1106): Lyon Blades are Anna and Bruno on the Slots and Chloé the Reserve;
 * Paris Fers are Dan. Every named member fights the whole team Match.
 */
describe('a team side: every named member fights the whole team Match', () => {
  const teams = new Map([
    ['team-lyon', ['anna', 'bruno', 'chloe']],
    ['team-paris', ['dan']],
  ]);
  const teamBout = (
    id: string,
    start: string,
    red: string | null,
    blue: string | null,
    result: { status?: string; winnerTeamId?: string | null } = {},
  ) => ({
    id,
    scheduledAt: at(start),
    durationMinutes: 10,
    liceId: 'l1',
    redRegistrationId: null,
    blueRegistrationId: null,
    redTeamId: red,
    blueTeamId: blue,
    ...result,
  });
  const teamSeat = (id: string, name: string) => ({
    sideId: id,
    registrationId: null,
    personId: null,
    personName: name,
    clubLabel: null,
    kind: 'team' as const,
    colour: null,
    logoUrl: null,
  });
  const teamPool = unit({
    id: 'pool-t',
    name: 'Pool 1',
    tournamentName: 'Team Longsword',
    members: [teamSeat('team-lyon', 'Lyon Blades'), teamSeat('team-paris', 'Paris Fers')],
    matches: [teamBout('t1', '10:00', 'team-lyon', 'team-paris')],
  });
  const withTeams = (units: AssignmentBoardPool[]) =>
    buildCommitments(inputs({ units, personIdsByTeam: teams }));

  it("gives each member of both teams the bout, a Reserve's included", () => {
    const fights = withTeams([teamPool]).filter((c) => c.kind === 'fight');
    expect(fights.map((c) => c.personId).sort()).toEqual(['anna', 'bruno', 'chloe', 'dan']);
    expect(fights.find((c) => c.personId === 'chloe')).toEqual({
      kind: 'fight',
      personId: 'chloe',
      matchId: 't1',
      groupId: 'pool-t',
      window: { startMs: ms('10:00'), endMs: ms('10:10') },
      label: 'Team Longsword · Pool 1',
    });
  });

  it('counts the members of a team seat in the Pool before any bout is drawn', () => {
    const drawn = { ...teamPool, matches: [] };
    const groups = withTeams([drawn]).filter((c) => c.kind === 'fight-pool');
    expect(groups.map((c) => c.personId).sort()).toEqual(['anna', 'bruno', 'chloe', 'dan']);
    expect(groups.every((c) => c.kind === 'fight-pool' && c.groupId === 'pool-t')).toBe(true);
  });

  it('gives nobody for a team the map does not hold, never a blank person', () => {
    const unknown = buildCommitments(inputs({ units: [teamPool] })).filter(
      (c) => c.kind === 'fight' || c.kind === 'fight-pool',
    );
    expect(unknown).toEqual([]);
  });

  it('frees the members of a team at the end of the bracket bout it lost, by the team', () => {
    const lost = { status: 'completed', winnerTeamId: 'team-paris' };
    const bracketUnit = (id: string, b: ReturnType<typeof teamBout>) =>
      unit({
        id,
        tournamentName: 'Team Longsword',
        kind: 'bracket',
        matchIds: [b.id],
        matches: [b],
      });
    const units = [
      bracketUnit('r1', teamBout('r1', '14:00', 'team-oslo', 'team-rome')),
      bracketUnit('qf', teamBout('qf', '14:30', 'team-lyon', 'team-paris', lost)),
      bracketUnit('f', teamBout('f', '17:00', null, null)),
    ];
    const spanOf = (personId: string) =>
      withTeams(units).find((c) => c.kind === 'fight-pool' && c.personId === personId)?.window;
    // Chloé is out with Lyon at 14:40; Dan is still in, to the end of the Final.
    expect(spanOf('chloe')).toEqual({ startMs: ms('14:00'), endMs: ms('14:40') });
    expect(spanOf('dan')).toEqual({ startMs: ms('14:00'), endMs: ms('17:10') });
  });

  it("puts a team's members on the slate", () => {
    const [slate] = slatePools(
      [teamPool],
      { personIdByRegistration: people, personIdsByTeam: teams },
      () => 3,
    );
    expect(slate?.fighterPersonIds.sort()).toEqual(['anna', 'bruno', 'chloe', 'dan']);
  });
});

describe('day slots (ADR-019 rest)', () => {
  const pool = (id: string, start: string) =>
    unit({ id, matches: [bout(`${id}-1`, start, 'reg-x', 'reg-y')] });

  it('numbers the distinct start times of a day in time order; one minute, one slot', () => {
    const units = [pool('c', '14:00'), pool('a', '08:00'), pool('b', '08:00'), pool('d', '10:00')];
    const { slotOf } = boardClock(units, day);
    expect(units.map((u) => slotOf(u))).toEqual([2, 0, 0, 1]);
  });

  it('starts each day again at 0', () => {
    const units = [pool('sat', '14:00'), unit({ id: 'sun', matches: [bout('s', null, 'x', 'y')] })];
    const sunday = { ...units[1]!, scheduledStart: '2026-10-04T09:00:00.000Z' };
    const { slotOf } = boardClock([units[0]!, sunday], day);
    expect([slotOf(units[0]!), slotOf(sunday)]).toEqual([0, 0]);
  });

  it('gives a bracket bout and an untimed unit no slot, and they make none (ruling 139)', () => {
    const bracket = { ...pool('br', '09:00'), kind: 'bracket' as const };
    const later = pool('p', '11:00');
    const { slotOf } = boardClock([bracket, later, final], day);
    expect([slotOf(bracket), slotOf(later), slotOf(final)]).toEqual([null, 0, null]);
  });
});

describe('targets', () => {
  it('a Pool is a Pool-scoped target over its hull', () => {
    expect(unitTarget(poolA, 'decl', clock)).toEqual({
      scope: 'pool',
      unitId: 'pool-a',
      poolId: 'pool-a',
      groupId: 'pool-a',
      matchIds: ['a1', 'a2'],
      window: { startMs: ms('10:00'), endMs: ms('10:20') },
      onTwoPistes: false,
      role: 'decl',
      tournamentId: 't-ls',
      day: '2026-10-03',
      slot: 0,
    });
  });

  it('a Pool with a bout dragged to another piste at the same time is on two pistes, one bout is not', () => {
    const [first, second] = poolA.matches;
    const dragged = { ...second!, liceId: 'another', scheduledAt: first!.scheduledAt };
    const split = { ...poolA, matches: [{ ...first!, liceId: 'one' }, dragged] };
    expect(unitTarget(split, 'decl', clock).onTwoPistes).toBe(true);
    expect(boutTarget(split, dragged.id, 'decl', clock)?.onTwoPistes).toBe(false);
    const voided = { ...split, matches: [split.matches[0]!, { ...dragged, status: 'voided' }] };
    expect(unitTarget(voided, 'decl', clock).onTwoPistes).toBe(false);
  });

  it('a Swiss unit and a bracket bout are Match-scoped, and an unplaced one has no day', () => {
    expect(unitTarget(swissP1, 'decl', clock)).toMatchObject({
      scope: 'match',
      poolId: null,
      groupId: 'swiss:t-ls',
      slot: 0,
    });
    expect(unitTarget(final, 'decl', clock)).toMatchObject({
      scope: 'match',
      groupId: null,
      window: null,
      day: null,
      slot: null,
    });
  });

  it('a Match-scoped row is judged on its own bout of its unit', () => {
    const row = { id: 'r2', person_id: 'lea', pool_id: null, match_id: 'a2', role: 'table' };
    expect(assignmentTarget(row, poolA, clock)).toMatchObject({
      scope: 'match',
      unitId: 'pool-a',
      poolId: 'pool-a',
      matchIds: ['a2'],
      window: { startMs: ms('10:10'), endMs: ms('10:20') },
      slot: 0,
    });
  });

  it('a duty not written yet takes its target whole', () => {
    const target = unitTarget(poolA, 'decl', clock);
    expect(dutyOn(target, 'lea', 'Longsword · A', 'a1')).toEqual({
      kind: 'referee',
      personId: 'lea',
      unitId: 'pool-a',
      poolId: 'pool-a',
      matchId: 'a1',
      role: 'decl',
      matchIds: ['a1', 'a2'],
      slot: 0,
      day: '2026-10-03',
      window: target.window,
      label: 'Longsword · A',
    });
  });

  it('finds the unit of a Pool row and of a bout row', () => {
    const unitOf = unitIndex([poolA, swissP2]);
    expect(unitOf({ pool_id: 'pool-a', match_id: null })?.id).toBe('pool-a');
    expect(unitOf({ pool_id: null, match_id: 's2' })?.id).toBe('swiss-r3-l2');
    expect(unitOf({ pool_id: null, match_id: 'nope' })).toBeNull();
  });
});

describe('the rest of what the board hands the checker', () => {
  const settings = {
    enableOwnPoolRule: true,
    enableOwnPoolSpanRule: false,
    enableTwoRolesRule: true,
    workshopConflictWarning: false,
    enforceRefereeNoBackToBack: true,
    refereeRestMinSlots: 2,
    maxBoutsPerDay: 12,
  };

  it('maps the settings to the Discouraged switches, rest and cap included', () => {
    expect(switchesOf(settings)).toEqual({
      ownPool: true,
      ownPoolSpan: false,
      twoRoles: true,
      attendWorkshop: false,
      restSlots: 2,
      maxBoutsPerDay: 12,
    });
  });

  it('turns rest off with its switch, whatever the number', () => {
    expect(switchesOf({ ...settings, enforceRefereeNoBackToBack: false }).restSlots).toBe(0);
  });

  it('builds the slate from the same units and fighters', () => {
    const [a] = slatePools(
      [{ ...poolA, scheduledEnd: at('10:20') }],
      { personIdByRegistration: people, personIdsByTeam: new Map() },
      () => 3,
    );
    expect(a).toEqual({
      id: 'pool-a',
      tournamentId: 't-ls',
      scheduledStart: at('10:00'),
      scheduledEnd: at('10:20'),
      roleSlotCount: 3,
      fighterPersonIds: ['lea', 'paul', 'marc'],
    });
  });
});
