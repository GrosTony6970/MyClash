/**
 * A team Tournament's Armoury (rulings 1406, 1419; armoury spec, calls 11-12): the stock of weapons
 * its Fighters roll for before a Match, as `tournaments.armoury` stores it: an ordered list of
 * (name, count), null when the Tournament has no Armoury. Names and counts only: no formula, no
 * face table (hard rule 5).
 *
 * The one reader of the stock and of its limits: the API (save) and the Team rules tab read it
 * here. A subpath, not the root barrel; it imports nothing, so it ships to pages.
 */

/** At most 20 weapon types per Armoury (call 12). */
export const ARMOURY_TYPES_MAX = 20;
/** 1 to 99 weapons of each type (call 12). */
export const ARMOURY_COUNT_MAX = 99;
/** A name of 1 to 60 characters (call 12). */
export const ARMOURY_NAME_MAX = 60;

export interface ArmouryWeapon {
  name: string;
  count: number;
}

const countFits = (count: unknown): count is number =>
  typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= ARMOURY_COUNT_MAX;

/**
 * Total reader of `tournaments.armoury`: null = no Armoury; never throws. Not an array is null. An
 * entry with no name (after a trim) or no whole count of 1 to 99 is dropped; every name is
 * trimmed.
 */
export function armouryOf(raw: unknown): ArmouryWeapon[] | null {
  if (!Array.isArray(raw)) return null;
  const list: ArmouryWeapon[] = [];
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { name, count } = entry as { name?: unknown; count?: unknown };
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed === '' || !countFits(count)) continue;
    list.push({ name: trimmed, count });
  }
  return list;
}

/** A name as stored: trimmed, inner spaces collapsed to one. */
export function armouryName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/**
 * The key two names are compared by: `armouryName`, lower case. No database function compares
 * names yet; the roll's function (the call's slice) must use this rule, and a test must pin the
 * two together (SQL's `btrim` takes spaces only, where `trim()` and `\s` take tabs too).
 */
export function armouryKey(name: string): string {
  return armouryName(name).toLowerCase();
}

/** The initiative dice: 20 faces (ruling 1407). A weapon roll has one face per type (ruling 1408). */
export const INITIATIVE_FACES = 20;

/** One weapon type on the rack: what is left of it in this call (negative when over-given). */
export interface RackLine {
  name: string;
  left: number;
}

/**
 * The rack (call 2 of the spec's races): the stock less the weapons `held` in the call, in stock
 * order, names compared by `armouryKey`. A held name that is no stock name (a type removed since)
 * is ignored; a count lowered under what is held shows as a negative line. Never stored.
 */
export function rackOf(stock: readonly ArmouryWeapon[], held: readonly string[]): RackLine[] {
  const taken = new Map<string, number>();
  for (const name of held) taken.set(armouryKey(name), (taken.get(armouryKey(name)) ?? 0) + 1);
  return stock.map(({ name, count }) => ({
    name,
    left: count - (taken.get(armouryKey(name)) ?? 0),
  }));
}

/** No type has a weapon left: a Fighter who comes now gets no roll (spec call 7). */
export const rackIsEmpty = (rack: readonly RackLine[]): boolean =>
  !rack.some(({ left }) => left > 0);

/** One Fighter's place in the call's queue: her key, her order in the call, her initiative rolls. */
export interface QueueSeat {
  key: string;
  order: number;
  initiative: readonly number[];
}

/**
 * Two lists, roll by roll, the higher first; a roll not made yet counts as the lowest, so a seat
 * still to roll its tie-break comes after the one that rolled it. A total order: "keep the order
 * while one list is a prefix of the other" is not one (A [14, 9] < D [14] < B [14, 12] < A).
 */
function byRolls(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const [x, y] = [a[i] ?? -Infinity, b[i] ?? -Infinity];
    if (x !== y) return x > y ? -1 : 1;
  }
  return 0;
}

/**
 * The queue (ruling 1407): seats with a roll first, highest first roll first, a tie broken by the
 * second roll and so on (`byRolls`); equal lists keep `order`. Seats with no roll come last, in
 * `order`. A new list; the input is not touched.
 */
export function queueOf<S extends QueueSeat>(seats: readonly S[]): S[] {
  // No roll is all "lowest" in `byRolls`: a seat with none sorts after every seat that rolled.
  return [...seats].sort((a, b) => byRolls(a.initiative, b.initiative) || a.order - b.order);
}

const isPrefix = (a: readonly number[], b: readonly number[]): boolean =>
  a.length <= b.length && a.every((v, i) => v === b[i]);

/** Both rolled, and one list is a prefix of the other, equal included: still tied (plan point 4). */
const prefixTied = (a: readonly number[], b: readonly number[]): boolean =>
  a.length > 0 && b.length > 0 && (isPrefix(a, b) || isPrefix(b, a));

/**
 * The seats with at least one roll whose list is a prefix of another seat's list, or has that
 * seat's list as a prefix (equal included): the tie stands until the lists differ. In queue order.
 */
export function tiedSeats<S extends QueueSeat>(seats: readonly S[]): S[] {
  return queueOf(seats).filter((seat) =>
    seats.some((other) => other !== seat && prefixTied(seat.initiative, other.initiative)),
  );
}

/**
 * In each tied group (seats joined by `prefixTied`, through each other), the seats with the
 * shortest list: the ones who roll next. A [14, 9] and D [14]: D rolls, A waits. In queue order.
 */
export function nextTieRollers<S extends QueueSeat>(seats: readonly S[]): S[] {
  const tied = tiedSeats(seats);
  const groupOf = new Map<S, number>();
  tied.forEach((seat, i) => {
    if (groupOf.has(seat)) return;
    const stack = [seat];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (groupOf.has(next)) continue;
      groupOf.set(next, i);
      for (const other of tied) {
        if (!groupOf.has(other) && prefixTied(next.initiative, other.initiative)) stack.push(other);
      }
    }
  });
  const shortest = new Map<number, number>();
  for (const seat of tied) {
    const group = groupOf.get(seat)!;
    shortest.set(group, Math.min(shortest.get(group) ?? Infinity, seat.initiative.length));
  }
  return tied.filter((seat) => seat.initiative.length === shortest.get(groupOf.get(seat)!));
}

/** A seat's key in a call: its Match, its team and its Slot number (spec call 1). */
export const seatKey = (matchId: string, teamId: string, number: number): string =>
  `${matchId}:${teamId}:${number}`;

export type ArmouryRefusalCode =
  | 'armoury_empty'
  | 'armoury_too_many_types'
  | 'armoury_name'
  | 'armoury_count'
  | 'armoury_duplicate';

/**
 * The first fault of a list a screen or the API is about to save; null when it fits. An empty
 * list is refused: "no Armoury" is null, and an empty stock would make a die of no face.
 */
export function armouryRefusal(
  list: readonly ArmouryWeapon[],
): { code: ArmouryRefusalCode; index: number } | null {
  if (list.length === 0) return { code: 'armoury_empty', index: 0 };
  if (list.length > ARMOURY_TYPES_MAX) {
    return { code: 'armoury_too_many_types', index: ARMOURY_TYPES_MAX };
  }
  const seen = new Set<string>();
  for (const [index, { name, count }] of list.entries()) {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed.length > ARMOURY_NAME_MAX) return { code: 'armoury_name', index };
    if (!countFits(count)) return { code: 'armoury_count', index };
    const key = armouryKey(name);
    if (seen.has(key)) return { code: 'armoury_duplicate', index };
    seen.add(key);
  }
  return null;
}

/** The kinds of a call's roll rows (migration 0325). */
export type CallRollKind = 'initiative' | 'initiative_fix' | 'weapon' | 'set' | 'exchange';

/** One Fighter of a call: a Slot number of a team in one of its bouts (spec call 1). */
export interface CallSeat extends QueueSeat {
  /** `seatKey(matchId, teamId, number)`. */
  key: string;
  matchId: string;
  teamId: string;
  teamName: string;
  number: number;
  /** Null for an empty Slot or a team with no names: the queue then reads "Lyon A, number 3". */
  memberName: string | null;
  /** Her place in the call before any roll: the bouts in order, red team first, then number. */
  order: number;
  /** Her initiative faces in roll order, each read through its latest fix (ruling 1423). */
  initiative: number[];
  /** Her live Match weapon in this bout; null for none. */
  weapon: string | null;
}

/** One row of a call's history, as `armoury_rolls` keeps it. */
export interface CallRoll {
  seq: number;
  matchId: string;
  teamId: string;
  number: number;
  kind: CallRollKind;
  /** The initiative roll an `initiative_fix` corrects; null otherwise. */
  fixesSeq: number | null;
  face: number | null;
  faces: number | null;
  /** The weapon a row gave; null for a "none left" face and for an initiative. */
  weapon: string | null;
  typed: boolean;
}

/** One call as the Armoury page shows it (`GET …/armoury/calls/:callId`). */
export interface ArmouryCallView {
  id: string;
  startedAt: string;
  closedAt: string | null;
  /** The count of the call's rolls: the next press sends it back. */
  seen: number;
  bouts: {
    matchId: string;
    redTeamId: string | null;
    blueTeamId: string | null;
    replaced: boolean;
  }[];
  seats: CallSeat[];
  rolls: CallRoll[];
  /** The stock of now; empty when the Armoury was switched off (ruling 1422). */
  stock: ArmouryWeapon[];
}

/** The Armoury page's first read (`GET tournaments/:id/armoury`). */
export interface ArmouryView {
  stock: ArmouryWeapon[] | null;
  /** Newest first; `matchIds` are the call's live links only. */
  calls: { id: string; startedAt: string; closedAt: string | null; matchIds: string[] }[];
  /** The Tournament's teams, for the bouts' names. */
  teams: { id: string; name: string; size: number }[];
}
