/**
 * Pure shaping for the gear-check desk — no Supabase, no Nest.
 */
import type { GearCheck, GearResult, MatchGear, MatchGearSide } from '@myclash/types/match-gear';
import type { RosterEntry } from './roster';

/** One `event_gear_checks` row as the gear screen's select returns it. */
export interface GearCheckRow {
  person_id: string;
  weapon_id: string;
  result: string;
  reason: string | null;
  checked_at: string;
}

export interface WeaponStatus {
  weaponId: string;
  weaponName: string;
  /** Null when this weapon has never been checked for this person. */
  result: GearResult | null;
  reason: string | null;
  checkedAt: string | null;
}

export interface GearEntry {
  person: RosterEntry;
  /** One line per weapon this person is entered in. Never empty in practice; see below. */
  weapons: WeaponStatus[];
}

/**
 * The current result per (person, weapon) from an append-only history.
 *
 * 0175 keeps every check so "failed at 09:20, passed at 09:50" is readable, so
 * "current" means newest. The rows arrive in id order (the read is paged by
 * id, ruling 1138), not by time, so this compares timestamps: the newest
 * `checked_at` wins, and a tie keeps the first row seen.
 */
export function latestCheckPerWeapon(rows: readonly GearCheckRow[]): Map<string, GearCheckRow> {
  const latest = new Map<string, GearCheckRow>();
  for (const row of rows) {
    const key = gearKey(row.person_id, row.weapon_id);
    const held = latest.get(key);
    if (!held || row.checked_at > held.checked_at) latest.set(key, row);
  }
  return latest;
}

export function gearKey(personId: string, weaponId: string): string {
  return `${personId}:${weaponId}`;
}

/**
 * One gear row: the person, then a line per weapon they are entered in.
 *
 * A fighter with NO resolvable weapon still gets a row with an empty list
 * rather than being dropped. `tournaments.weapon` is free text, so a typo that
 * fails to resolve to a catalog entry is a real and silent possibility — and a
 * fighter who vanishes from the gear screen entirely is worse than one the
 * volunteer can see and escalate.
 */
export function buildGearEntry(
  person: RosterEntry,
  weapons: ReadonlyArray<{ id: string; name: string }>,
  latest: Map<string, GearCheckRow>,
): GearEntry {
  return {
    person,
    weapons: weapons.map((weapon) => {
      const row = latest.get(gearKey(person.personId, weapon.id));
      return {
        weaponId: weapon.id,
        weaponName: weapon.name,
        result: row ? toGearResult(row.result) : null,
        reason: row?.reason ?? null,
        checkedAt: row?.checked_at ?? null,
      };
    }),
  };
}

/**
 * Anything unrecognised becomes null — "not checked" — rather than being
 * coerced into a pass. The direction matters: a stored value this build does
 * not know about must read as unchecked, never as cleared to fight.
 */
function toGearResult(value: string): GearResult | null {
  return value === 'pass' || value === 'fail' || value === 'conditional' ? value : null;
}

/** One named member of a team side, as the roster holds her. */
export interface GearMemberWho {
  teamSlotId: string;
  personId: string;
  name: string;
  /** The Slot number; null for a Reserve. */
  position: number | null;
}

/**
 * Who stands on one side of a bout: a Fighter's Person (null when her Registration names nobody),
 * or a team's named members in roster order (null when the roster read failed).
 */
export type GearSideWho =
  | { kind: 'individual'; personId: string | null }
  | { kind: 'team'; members: readonly GearMemberWho[] | null };

/**
 * The gear standing of the two sides about to fight, for ONE weapon.
 *
 * The gear screen answers "every weapon this person is entered in"; the pad
 * asks a narrower question — the fighter in front of the referee, for the
 * weapon of this bout. A longsword pass says nothing about the rapier they
 * fight with after lunch, so widening this to any-weapon would report a
 * clearance that was never given.
 *
 * A team side names each of its members with her own latest check, in the
 * roster's order: Slot holders by Slot number, then the Reserves (rulings
 * 1113, 1136).
 *
 * A person with no check, or a weapon that never resolved to the catalog,
 * comes back as `result: null` — unchecked. Never as a pass.
 */
export function buildMatchGear(input: {
  weapon: { id: string; name: string } | null;
  red: GearSideWho;
  blue: GearSideWho;
  latest: Map<string, GearCheckRow>;
}): MatchGear {
  const checkOf = (personId: string | null): GearCheck => {
    const row =
      personId && input.weapon ? input.latest.get(gearKey(personId, input.weapon.id)) : undefined;
    return {
      result: row ? toGearResult(row.result) : null,
      reason: row?.reason ?? null,
      checkedAt: row?.checked_at ?? null,
    };
  };
  const side = (who: GearSideWho): MatchGearSide =>
    who.kind === 'individual'
      ? { kind: 'individual', ...checkOf(who.personId) }
      : {
          kind: 'team',
          members:
            who.members?.map((member) => ({
              teamSlotId: member.teamSlotId,
              name: member.name,
              position: member.position,
              reserve: member.position === null,
              ...checkOf(member.personId),
            })) ?? null,
        };

  return {
    weaponName: input.weapon?.name ?? null,
    red: side(input.red),
    blue: side(input.blue),
  };
}

/** Every Person a check is read for: each Fighter, and each named member of each team. */
export function gearPersonIds(sides: readonly GearSideWho[]): string[] {
  return sides.flatMap((who) =>
    who.kind === 'individual'
      ? who.personId
        ? [who.personId]
        : []
      : (who.members ?? []).map((member) => member.personId),
  );
}
