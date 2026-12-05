/**
 * Who is on the piste in a team Match, from its line-up rows (docs/HIERARCHY.md, Line-up). The one
 * owner: the API and the TV payload ask here; the public Match page and the pad will (slice 2b).
 * Types and pure functions, on a subpath: it ships to no page through the package root.
 */

/**
 * Who was on when a hit, a card or a protest was entered, stamped on it. `teamSlotId` is the
 * member's row of the team; null when the Slot had no named member (`position` still says which).
 */
export interface SlotStamp {
  teamSlotId: string | null;
  /** The number on the piste, from 1. */
  position: number;
}

/** One change of who is on, for one team of one Match. */
export interface LineupRow {
  id: string;
  teamId: string;
  /** The changes of one team in one Match, counted from 1. A reset or a re-fill starts again at 1. */
  turn: number;
  /** The number on the piste, from 1. */
  position: number;
  /** The member's row of the team; null for a number with no named member. */
  teamSlotId: string | null;
  /** The member's name; null when nobody is named, or when the member was removed. */
  name: string | null;
  /** Whether the member's row lost its Person: the number stays, the name is gone. */
  removed: boolean;
  /** The tap, as the server places it; a correction can hold the time of the tap it replaced. */
  occurredAt: string;
  /** The version of the row: an overwrite keeps the id and moves this forward. */
  recordedAt: string;
  /** A reset or a bracket re-fill voids rows; neither deletes them. */
  voided: boolean;
  /**
   * The duel of a series of duels this pick is for, 1 to 11 (the extra one after ten). Null: a
   * relay row, or a pad of before slice 6. Absent: an API of before slice 6.
   */
  duel?: number | null;
}

/** One named member of a team side of a bout. */
export interface BoutTeamMember {
  teamSlotId: string;
  /** The Slot number, from 1; null for a Reserve. */
  position: number | null;
  name: string;
}

/** A team side of a bout. */
export interface BoutTeam {
  /** The number of Slots. */
  size: number;
  /** The named members: the Slot holders by Slot number, then the Reserves. */
  members: BoutTeamMember[];
}

/**
 * A team side of a bout, as the summary and the TV payload say it. Null: the side is no team, or
 * its team cannot be sent. 'unknown': the roster could not be read, so the pad keeps the members it
 * holds (`withHeldMembers`); the TV holds nothing, and shows that side no "next" and, under
 * survivor, no count.
 */
export type BoutTeamAnswer = BoutTeam | 'unknown' | null;

/** Who is on for one team. */
export type OnPiste = Pick<LineupRow, 'position' | 'teamSlotId' | 'name' | 'removed'>;

/**
 * Who is on for one side, as the TV payload says it. Null: the side is no team, or its team has no
 * line-up yet. 'unknown': the line-ups could not be read, so the TV keeps the last name it knew
 * (`on-piste-memory.ts`, slice 2b).
 */
export type OnPisteAnswer = OnPiste | 'unknown' | null;

/**
 * What `onPisteOf` reads of a row: a reader that holds less than a whole row can still ask. The TV
 * payload's line-up rows have this shape (slice 4, call 27).
 */
export type OnPisteRow = OnPiste &
  Pick<LineupRow, 'teamId' | 'turn' | 'occurredAt' | 'voided' | 'duel'>;

/**
 * The row that says who is on for this team: of its highest turn, not voided. Two rows of one turn
 * (two pads, before either heard the other): the later tap wins, as in `record_match_lineup` (0296).
 * A correction that names its tap wins there whatever the times: the server keeps one row of the
 * turn, and a pad that holds both hands over the correction alone. Null when the team has no row
 * yet. The row itself, so its `occurredAt` says since when that Fighter is on (the TV's leg).
 */
export function onPisteRow<R extends OnPisteRow>(rows: readonly R[], teamId: string): R | null {
  let on: R | null = null;
  for (const row of rows) {
    if (row.teamId !== teamId || row.voided) continue;
    if (on === null || comesAfter(row, on)) on = row;
  }
  return on;
}

/** Who is on for this team: the member and number of its `onPisteRow`. */
export function onPisteOf(rows: readonly OnPisteRow[], teamId: string): OnPiste | null {
  const on = onPisteRow(rows, teamId);
  if (on === null) return null;
  return { position: on.position, teamSlotId: on.teamSlotId, name: on.name, removed: on.removed };
}

function comesAfter(a: OnPisteRow, b: OnPisteRow): boolean {
  if (a.turn !== b.turn) return a.turn > b.turn;
  // As times, not as text: a raw row and the pad do not write one time the same way.
  return Date.parse(a.occurredAt) > Date.parse(b.occurredAt);
}

/**
 * Who "Change fighter" proposes next for this team (slice 2b, call 8): the number after the one on
 * the piste, back to 1 after the last Slot. The Fighter who last held that number in this Match
 * holds it again: a Reserve who took number 2 keeps it for the rest of the Match. A last holder who
 * is no longer a live member of `team` (her row was removed since), or a number nobody held yet,
 * gives that number's Slot holder, or no member (`teamSlotId` null) for an empty Slot. Null when
 * nobody is on: there is no number to go on from (ruling 1204). With the team's declared Order
 * (`order`, slice 5 call 11), the number and its holder follow it (`numberAfter`, `holderOf`).
 */
export function proposedNext(
  team: BoutTeam,
  rows: readonly OnPisteRow[],
  teamId: string,
  order: TeamOrder | null = null,
): SlotStamp | null {
  const on = onPisteOf(rows, teamId);
  if (on === null) return null;
  return holderOf(team, rows, teamId, numberAfter(team, on.position, order), order);
}

/**
 * The next Fighter past the numbers survivor used up (slice 3b, call 22): `proposedNext`, then each
 * number after it in turn (`numberAfter`, `holderOf`: its rule), in the Order's sequence when the
 * team declared one. Null when nobody is on, or when every other number is used up: nothing is
 * proposed. Picking a used-up Fighter stays allowed (anti-goal 3). The pad's "Change fighter" and
 * the TV's "next" ask here (slice 4, call 26). `order` is required (slice 5, call 20): each caller
 * says whether it holds one, so neither can follow the Slot order while the other follows an Order.
 */
export function proposedFresh(
  team: BoutTeam,
  rows: readonly OnPisteRow[],
  teamId: string,
  usedUp: readonly number[],
  order: TeamOrder | null,
): SlotStamp | null {
  let next = proposedNext(team, rows, teamId, order);
  for (let left = team.size - 1; next !== null && usedUp.includes(next.position); left -= 1) {
    if (left <= 1) return null;
    next = holderOf(team, rows, teamId, numberAfter(team, next.position, order), order);
  }
  return next;
}

/**
 * The number after `position`. With an Order that holds `position`: the number at the next place,
 * back to place 1 after the last (slice 5, call 11). Otherwise the next Slot number, back to 1 after
 * the last Slot (slice 2b, design call 3).
 */
export function numberAfter(
  team: BoutTeam,
  position: number,
  order: TeamOrder | null = null,
): number {
  const places = order?.places ?? [];
  const place = places.findIndex((one) => one.position === position);
  const after = place >= 0 ? places[(place + 1) % places.length] : undefined;
  return after?.position ?? (position >= team.size ? 1 : position + 1);
}

/**
 * Who holds `position` for this team in this Match (`proposedNext`'s rule): its last holder who is
 * still a live member of `team` (ruling 1282); else the member the Order names at that number, when
 * she is a live member who took no other number this Match (slice 5, call 11: a Reserve who already
 * holds 1 is never proposed for 2 as well); else that number's Slot holder, or no member
 * (`teamSlotId` null) for an empty Slot.
 */
export function holderOf(
  team: BoutTeam,
  rows: readonly OnPisteRow[],
  teamId: string,
  position: number,
  order: TeamOrder | null = null,
): SlotStamp {
  let last: OnPisteRow | null = null;
  for (const row of rows) {
    if (row.teamId !== teamId || row.voided || row.position !== position) continue;
    if (last === null || comesAfter(row, last)) last = row;
  }
  const live = (id: string | null) => team.members.some((member) => member.teamSlotId === id);
  if (last !== null && live(last.teamSlotId)) return { position, teamSlotId: last.teamSlotId };
  const declared = order?.places.find((place) => place.position === position)?.teamSlotId ?? null;
  const first = declared === null ? null : firstNumberOf(rows, teamId, declared);
  if (declared !== null && live(declared) && (first === null || first === position)) {
    return { position, teamSlotId: declared };
  }
  const holder = team.members.find((member) => member.position === position);
  return { position, teamSlotId: holder?.teamSlotId ?? null };
}

/**
 * Who comes on at place 1 of the team's Order (rulings 1256, 1282): at the Start, and again at each
 * round's Start. `holderOf` place 1's number, so a Reserve who held that number this Match comes on
 * again. An Order with no place (the server stores none) gives number 1.
 */
export function placeOneOf(
  team: BoutTeam,
  rows: readonly OnPisteRow[],
  teamId: string,
  order: TeamOrder,
): SlotStamp {
  return holderOf(team, rows, teamId, order.places[0]?.position ?? 1, order);
}

/**
 * The first number a member took in this Match (ruling 1282): the number of her row of the lowest
 * turn that is not voided (a reset or a re-fill voids the rows: she then starts fresh). Null when
 * she has taken none. Moved from the pad's `reserve-number.ts` (slice 5, call 11), which re-exports
 * it.
 */
export function firstNumberOf(
  rows: readonly OnPisteRow[],
  teamId: string,
  teamSlotId: string,
): number | null {
  let first: OnPisteRow | null = null;
  for (const row of rows) {
    if (row.teamId !== teamId || row.voided || row.teamSlotId !== teamSlotId) continue;
    if (first === null || row.turn < first.turn) first = row;
  }
  return first?.position ?? null;
}

/**
 * One place of a team's Order (docs/HIERARCHY.md, Order): the number that comes on there, and the
 * member's row that holds it, or null when nobody is named (a Reserve's row at a number).
 */
export interface OrderPlace {
  /** The Slot number, from 1. */
  position: number;
  teamSlotId: string | null;
}

/** A team's Order: place n is `places[n - 1]`. */
export interface TeamOrder {
  teamId: string;
  places: OrderPlace[];
}

/** A place as the server answers it, with the member's name (`LineupRow`'s two fields). */
export type DeclaredPlace = OrderPlace & Pick<LineupRow, 'name' | 'removed'>;

/** The pair: both teams' Orders of one Match, stored together (0301). Find a team by its id. */
export interface DeclaredOrders {
  /** The pad's id of the pair. */
  clientUuid: string;
  recordedAt: string;
  teams: { teamId: string; places: DeclaredPlace[] }[];
}

/**
 * A bout's pair, as the summary and the TV payload say it. Null: no pair, or a bout of no team.
 * 'unknown': the pair could not be read, so a reader keeps what it holds.
 */
export type DeclaredOrdersAnswer = DeclaredOrders | 'unknown' | null;

/**
 * A team's Order in a bout's pair. Null for no pair, a pair not read ('unknown'), an API of before
 * slice 5 (no key), or a team the pair does not hold (a re-fill since): "next" then follows the Slot
 * order.
 */
export function orderOf(
  orders: DeclaredOrdersAnswer | undefined,
  teamId: string,
): TeamOrder | null {
  if (!orders || orders === 'unknown') return null;
  return orders.teams.find((team) => team.teamId === teamId) ?? null;
}

/** The turn of the team's next change: one after its highest turn that is not voided, or 1. */
export function nextTurnOf(
  rows: readonly Pick<LineupRow, 'teamId' | 'turn' | 'voided'>[],
  teamId: string,
): number {
  return rows
    .filter((row) => row.teamId === teamId && !row.voided)
    .reduce((next, row) => Math.max(next, row.turn + 1), 1);
}
