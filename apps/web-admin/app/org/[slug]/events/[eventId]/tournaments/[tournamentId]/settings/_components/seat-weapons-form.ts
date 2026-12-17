import { mostDuelsOf } from '@myclash/types';
import type { TeamRule } from '@myclash/types/team-rules';
import { SEAT_WEAPONS_MAX, type SeatWeapons } from '@myclash/types/seat-weapons';
import type { ArmouryWeapon } from '@myclash/types/armoury';
import type { TeamDuels } from '@/lib/duel-seats';
import type { TeamTournament } from '../../../../teams/team-form';
import { sameForm } from '../../../_shared/useSavedSnapshot';
import { rulesOf, type TeamRulesForm } from './team-rules-form';
import { armouryOfForm, type ArmouryForm } from './armoury-form';

/**
 * The "Weapon per seat" block of the Team rules tab (slice 7c; rulings 1317, 1334; Calls 69, 74):
 * a LABEL per number, saved by the tab's one Save. Pure.
 */

/** What the tab shows, and what it last read or saved: its rules, its labels and its Armoury. */
export interface TabValues {
  form: TeamRulesForm;
  seats: SeatWeapons;
  armoury: ArmouryForm;
}

/** The block's part of the tab's read (Calls 69, 73, 74). */
export interface SeatsRead {
  /** The labels as picked now, always in `seatWeaponsOf`'s shape: no trailing null. */
  list: SeatWeapons;
  /** Takes the list a pick made; the block passes it through `seatWeaponsOf` first. */
  set: (list: SeatWeapons) => void;
  /** The labels as last read or saved: one opens the block, and each stays offered at its number. */
  saved: SeatWeapons;
  defaultSize: number | null;
  /** The Tournament's weapon as read; null for none (Call 73). */
  weapon: string | null;
}

/** The block's part of the tab's read: the labels picked and stored, and the Tournament as read. */
export function seatsReadOf(
  list: SeatWeapons,
  set: SeatsRead['set'],
  stored: TabValues | null,
  tournament: TeamTournament | null,
): SeatsRead {
  const defaultSize = tournament?.teamDefaultSize ?? null;
  return { list, set, saved: stored?.seats ?? [], defaultSize, weapon: tournament?.weapon ?? null };
}

/** A label a Save had refused (`seat_weapon_unknown`): its number, the name, and the sentence. */
export interface SeatIssue {
  seat: number;
  value: string;
  sentence: string;
}

/**
 * How many pickers the open block shows (Call 74): every number a bout can use, up to 10. The most
 * of the default team size, the stored list's length and the picked list's, the most duels of a
 * phase of the series, and the number "Add a number" asked for (`asked`, 0 for none); at least 1.
 * The stored length counts while a label is picked back to None, so its picker never vanishes
 * (review C2 I1). A team's own size is not in the tab's read: the organiser adds that number by hand.
 */
export function pickerCountOf(
  seats: Pick<SeatsRead, 'defaultSize' | 'list' | 'saved'>,
  teamDuels: TeamDuels | null,
  asked: number,
): number {
  const duels = teamDuels ? mostDuelsOf(teamDuels) : 0;
  const labels = Math.max(seats.list.length, seats.saved.length);
  return Math.min(SEAT_WEAPONS_MAX, Math.max(1, seats.defaultSize ?? 0, labels, duels, asked));
}

/**
 * The Save's body (Call 69): `teamRules` when the rules moved from `saved`, `seatWeapons` when the
 * labels did, `armoury` when the Armoury did (`armouryOfForm`: null when off); none moved, the
 * rules alone, as before 7c. Stored rules that cannot be read (`unreadable`) count as moved, so any
 * Save repairs them. A save of labels or of the Armoury alone never sends the rules again: a
 * stored rating rule whose weapon was removed since would be refused for a rule the organiser did
 * not touch.
 */
export function saveBodyOf(
  now: TabValues,
  saved: TabValues,
  unreadable: boolean,
): { teamRules?: TeamRule[]; seatWeapons?: SeatWeapons; armoury?: ArmouryWeapon[] | null } {
  const seatsMoved = !sameForm(now.seats, saved.seats);
  const armouryMoved = !sameForm(now.armoury, saved.armoury);
  const rulesMoved = unreadable || !sameForm(now.form, saved.form);
  return {
    ...(rulesMoved || (!seatsMoved && !armouryMoved) ? { teamRules: rulesOf(now.form) } : {}),
    ...(seatsMoved ? { seatWeapons: now.seats } : {}),
    ...(armouryMoved ? { armoury: armouryOfForm(now.armoury) } : {}),
  };
}
