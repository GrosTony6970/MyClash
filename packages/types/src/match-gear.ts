/**
 * The gear standing of one bout's two sides, for the pad (`GET staff/gear/match/:matchId`). One
 * owner: the API's `buildMatchGear` returns it and web-staff's `useMatchGear` reads it. Types only,
 * on a subpath: it ships to no page through the package root.
 *
 * A side is a Fighter (her Registration) or a team (ADR-022). A team side names every member of the
 * team, Slot holders by Slot number then the Reserves (rulings 1113, 1136).
 */

export type GearResult = 'pass' | 'fail' | 'conditional';

/** The latest check of one Person for the bout's weapon. */
export interface GearCheck {
  /** Null when this Person has never been checked for this bout's weapon. */
  result: GearResult | null;
  reason: string | null;
  checkedAt: string | null;
}

/** A Fighter's side. */
export interface IndividualGearSide extends GearCheck {
  kind: 'individual';
}

/** One named member of a team side. */
export interface TeamGearMember extends GearCheck {
  /** The member's row of the team, as a line-up and a stamp name it. */
  teamSlotId: string;
  name: string;
  /** The Slot number, from 1; null for a Reserve. */
  position: number | null;
  reserve: boolean;
}

/** A team side. */
export interface TeamGearSide {
  kind: 'team';
  /**
   * The named members, Slot holders by Slot number then the Reserves; empty when the team names
   * nobody yet. Null when the roster read failed: the pad shows nothing for this side.
   */
  members: TeamGearMember[] | null;
}

export type MatchGearSide = IndividualGearSide | TeamGearSide;

export interface MatchGear {
  /** The bout's weapon, resolved to the catalog. Null when it did not resolve. */
  weaponName: string | null;
  red: MatchGearSide;
  blue: MatchGearSide;
}
