'use client';

import type { TeamDuels } from '@/lib/duel-seats';
import { ArmouryBlock } from './ArmouryBlock';
import type { ArmouryForm } from './armoury-form';
import { SeatWeaponsBlock } from './SeatWeaponsBlock';
import type { SeatIssue, SeatsRead } from './seat-weapons-form';

/**
 * The two weapon blocks of the Team rules tab, "Weapon per seat" then "Armoury": a Tournament has
 * one or the other, never both (armoury spec, call 3). While the Armoury is on, the weapon per
 * seat is closed to changes; while a weapon per seat is picked, the Armoury cannot be switched on.
 */
export function WeaponBlocks(props: {
  read: {
    seats: SeatsRead;
    teamDuels: TeamDuels | null;
    armoury: { rows: ArmouryForm; set: (rows: ArmouryForm) => void };
  };
  /** What the last Save found wrong: a label, and the Armoury. */
  issues: { seatIssue: SeatIssue | null; armouryIssue: string | null };
}) {
  const { read, issues } = props;
  return (
    <>
      <SeatWeaponsBlock
        read={read}
        issue={issues.seatIssue}
        disabled={read.armoury.rows !== null}
      />
      <ArmouryBlock
        armoury={read.armoury.rows}
        set={read.armoury.set}
        seatsSet={read.seats.list.length > 0}
        issue={issues.armouryIssue}
      />
    </>
  );
}
