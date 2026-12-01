import { describe, expect, it } from 'vitest';
import {
  buildGearEntry,
  buildMatchGear,
  gearPersonIds,
  latestCheckPerWeapon,
  type GearCheckRow,
  type GearSideWho,
} from './gear';
import { mapRosterRow, type RosterPersonRow } from './roster';

const PERSON: RosterPersonRow = {
  id: 'p1',
  given_name: 'Julie',
  family_name: 'Bonnet',
  club_id: null,
  global_person_id: null,
  clubs: null,
  global_persons: null,
};

function check(over: Partial<GearCheckRow> = {}): GearCheckRow {
  return {
    person_id: 'p1',
    weapon_id: 'w-longsword',
    result: 'pass',
    reason: null,
    checked_at: '2026-08-08T09:00:00.000Z',
    ...over,
  };
}

describe('latestCheckPerWeapon', () => {
  it('takes the newest row per (person, weapon), which is the re-check', () => {
    // 0175 is append-only precisely so "failed at 09:20, passed at 09:50" is
    // readable. The current answer must be the second one.
    const latest = latestCheckPerWeapon([
      check({ result: 'fail', checked_at: '2026-08-08T09:20:00.000Z' }),
      check({ result: 'pass', checked_at: '2026-08-08T09:50:00.000Z' }),
    ]);

    expect(latest.get('p1:w-longsword')?.result).toBe('pass');
  });

  it('does not depend on the query ordering to pick the winner', () => {
    // The query orders checked_at DESC, but comparing timestamps rather than
    // trusting arrival order means a caller who forgets the ORDER BY gets the
    // right answer instead of a silently stale one.
    const latest = latestCheckPerWeapon([
      check({ result: 'pass', checked_at: '2026-08-08T09:50:00.000Z' }),
      check({ result: 'fail', checked_at: '2026-08-08T09:20:00.000Z' }),
    ]);

    expect(latest.get('p1:w-longsword')?.result).toBe('pass');
  });

  it('keeps weapons independent for the same person', () => {
    const latest = latestCheckPerWeapon([
      check({ weapon_id: 'w-longsword', result: 'pass' }),
      check({ weapon_id: 'w-rapier', result: 'fail' }),
    ]);

    expect(latest.get('p1:w-longsword')?.result).toBe('pass');
    expect(latest.get('p1:w-rapier')?.result).toBe('fail');
  });
});

describe('buildGearEntry', () => {
  const person = mapRosterRow(PERSON, null, null, null);

  it('renders one line per entered weapon, unchecked until there is a row', () => {
    const entry = buildGearEntry(
      person,
      [
        { id: 'w-longsword', name: 'Longsword' },
        { id: 'w-rapier', name: 'Rapier' },
      ],
      latestCheckPerWeapon([check({ weapon_id: 'w-longsword', result: 'pass' })]),
    );

    expect(entry.weapons.map((w) => [w.weaponName, w.result])).toEqual([
      ['Longsword', 'pass'],
      ['Rapier', null],
    ]);
  });

  it('carries the reason so the piste can read WHAT to watch for', () => {
    const entry = buildGearEntry(
      person,
      [{ id: 'w-longsword', name: 'Longsword' }],
      latestCheckPerWeapon([
        check({ result: 'conditional', reason: 'gorget too loose, retighten before first bout' }),
      ]),
    );

    expect(entry.weapons[0]?.reason).toMatch(/gorget/);
  });

  it('keeps a fighter with NO resolvable weapon on the screen', () => {
    // tournaments.weapon is free text, so a typo that fails to resolve to a
    // catalog entry is real and silent. A fighter who vanishes from the gear
    // screen entirely is worse than one the volunteer can see and escalate.
    const entry = buildGearEntry(person, [], new Map());

    expect(entry.person.personId).toBe('p1');
    expect(entry.weapons).toEqual([]);
  });

  it('treats an unrecognised stored result as unchecked, never as a pass', () => {
    // The direction matters: a value this build does not know about must read
    // as "not checked", not as "cleared to fight".
    const entry = buildGearEntry(
      person,
      [{ id: 'w-longsword', name: 'Longsword' }],
      latestCheckPerWeapon([check({ result: 'probably_fine' })]),
    );

    expect(entry.weapons[0]?.result).toBeNull();
  });
});

const fighter = (personId: string | null): GearSideWho => ({ kind: 'individual', personId });

describe('buildMatchGear', () => {
  const weapon = { id: 'w-longsword', name: 'Longsword' };

  it('reports each side for the weapon of THIS bout', () => {
    const gear = buildMatchGear({
      weapon,
      red: fighter('p1'),
      blue: fighter('p2'),
      latest: latestCheckPerWeapon([
        check({ person_id: 'p1', result: 'fail', reason: 'no gorget' }),
        check({ person_id: 'p2', result: 'pass' }),
      ]),
    });

    expect(gear.weaponName).toBe('Longsword');
    expect(gear.red).toMatchObject({ result: 'fail', reason: 'no gorget' });
    expect(gear.blue).toMatchObject({ result: 'pass' });
  });

  it('ignores a pass recorded for a DIFFERENT weapon', () => {
    // A longsword pass says nothing about the rapier they fight with after
    // lunch. Widening this to any-weapon would report a clearance never given.
    const gear = buildMatchGear({
      weapon: { id: 'w-rapier', name: 'Rapier' },
      red: fighter('p1'),
      blue: fighter(null),
      latest: latestCheckPerWeapon([check({ person_id: 'p1', weapon_id: 'w-longsword' })]),
    });

    expect(gear.red).toMatchObject({ result: null });
  });

  it('reads an unresolvable weapon as unchecked, never as a pass', () => {
    const gear = buildMatchGear({
      weapon: null,
      red: fighter('p1'),
      blue: fighter('p2'),
      latest: latestCheckPerWeapon([check({ person_id: 'p1' })]),
    });

    expect(gear.weaponName).toBeNull();
    expect(gear.red).toMatchObject({ result: null });
    expect(gear.blue).toMatchObject({ result: null });
  });

  it('reads a side with no registration as unchecked', () => {
    const gear = buildMatchGear({
      weapon,
      red: fighter(null),
      blue: fighter('p2'),
      latest: latestCheckPerWeapon([
        check({ person_id: 'p2', result: 'conditional', reason: 'x' }),
      ]),
    });

    expect(gear.red).toEqual({ kind: 'individual', result: null, reason: null, checkedAt: null });
    expect(gear.blue).toMatchObject({ kind: 'individual', result: 'conditional' });
  });
});

describe('buildMatchGear: a team side (rulings 1113, 1136)', () => {
  const weapon = { id: 'w-longsword', name: 'Longsword' };
  const lyon: GearSideWho = {
    kind: 'team',
    members: [
      { teamSlotId: 'slot-anna', personId: 'anna', name: 'Anna Petit', position: 1 },
      { teamSlotId: 'slot-bea', personId: 'bea', name: 'Bea Roux', position: 2 },
      { teamSlotId: 'slot-chloe', personId: 'chloe', name: 'Chloe Martin', position: null },
    ],
  };

  it("names every member with her row and her own check, in the roster's order, the Reserve marked", () => {
    const gear = buildMatchGear({
      weapon,
      red: lyon,
      blue: { kind: 'team', members: [] },
      latest: latestCheckPerWeapon([
        check({ person_id: 'anna', result: 'pass' }),
        check({ person_id: 'chloe', result: 'conditional', reason: 'mask strap' }),
        check({ person_id: 'bea', weapon_id: 'w-rapier', result: 'pass' }),
      ]),
    });

    expect(gear.red).toEqual({
      kind: 'team',
      members: [
        {
          teamSlotId: 'slot-anna',
          name: 'Anna Petit',
          position: 1,
          reserve: false,
          result: 'pass',
          reason: null,
          checkedAt: '2026-08-08T09:00:00.000Z',
        },
        {
          teamSlotId: 'slot-bea',
          name: 'Bea Roux',
          position: 2,
          reserve: false,
          result: null,
          reason: null,
          checkedAt: null,
        },
        {
          teamSlotId: 'slot-chloe',
          name: 'Chloe Martin',
          position: null,
          reserve: true,
          result: 'conditional',
          reason: 'mask strap',
          checkedAt: '2026-08-08T09:00:00.000Z',
        },
      ],
    });
    expect(gear.blue).toEqual({ kind: 'team', members: [] });
  });

  it('keeps a side whose roster is unknown as null, not as a team with no names', () => {
    const gear = buildMatchGear({
      weapon,
      red: { kind: 'team', members: null },
      blue: lyon,
      latest: new Map(),
    });

    expect(gear.red).toEqual({ kind: 'team', members: null });
    expect(gear.blue.kind === 'team' && gear.blue.members?.length).toBe(3);
  });

  it('asks for the check of every Fighter and every named member, and of no one else', () => {
    expect(
      gearPersonIds([lyon, fighter('p1'), fighter(null), { kind: 'team', members: null }]),
    ).toEqual(['anna', 'bea', 'chloe', 'p1']);
  });
});
