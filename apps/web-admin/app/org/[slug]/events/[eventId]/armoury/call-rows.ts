import {
  INITIATIVE_FACES,
  type ArmouryWeapon,
  type CallRoll,
  type CallSeat,
} from '@myclash/types/armoury';
import type { Translate } from './armoury-words';

/** The rows that give or take a weapon. */
const WEAPON_KINDS = new Set<CallRoll['kind']>(['weapon', 'set', 'exchange']);

const ownRows = (rolls: readonly CallRoll[], seat: CallSeat) =>
  rolls
    .filter(
      (r) => r.matchId === seat.matchId && r.teamId === seat.teamId && r.number === seat.number,
    )
    .sort((a, b) => a.seq - b.seq);

/** "Anna (2)", or "Number 3" for an empty Slot or a team with no names (Review Focus 2). */
export function fighterWords(seat: CallSeat, t: Translate): string {
  return seat.memberName
    ? t('organizer.armoury.board.named', { name: seat.memberName, n: seat.number })
    : t('organizer.armoury.board.numberOf', { n: seat.number });
}

/** Her initiative faces, each after the first said as a roll again: "14 · again 11"; '' for none. */
export function initiativeWords(seat: CallSeat, t: Translate): string {
  return againWords(seat.initiative.map(String), 'organizer.armoury.board.again', t);
}

/**
 * Her initiative rolls in roll order, each with its `seq` (what a fix names) and its face through
 * its latest fix (ruling 1423), as the API reads `CallSeat.initiative`.
 */
export function initiativeRolls(
  rolls: readonly CallRoll[],
  seat: CallSeat,
): { seq: number; face: number }[] {
  const own = ownRows(rolls, seat);
  const fixed = new Map<number, number>();
  for (const fix of own.filter((r) => r.kind === 'initiative_fix')) {
    // A fix row always names a roll and a face (migration 0325).
    fixed.set(fix.fixesSeq!, fix.face!);
  }
  return own
    .filter((r) => r.kind === 'initiative')
    .map((r) => ({ seq: r.seq, face: fixed.get(r.seq) ?? r.face! }));
}

/** A typed initiative face: a whole number of 1 to 20, else null (the field says why). */
export function faceOf(text: string): number | null {
  // A blank reads as 0: below 1, refused with the rest.
  const face = Number(text.trim());
  return Number.isInteger(face) && face >= 1 && face <= INITIATIVE_FACES ? face : null;
}

/** The faces of a list in order, each after the first joined by `key`; '' for none. */
function againWords(faces: readonly string[], key: string, t: Translate): string {
  const [first = '', ...rest] = faces;
  return rest.reduce((line, face) => t(key, { line, face }), first);
}

/**
 * The rows of her last weapon press: its "none left" faces, then the face that gave her weapon.
 * None when a "set" or an "exchange" gave her the weapon she holds since: those faces would name
 * a weapon she no longer has.
 */
export function lastWeaponPress(rolls: readonly CallRoll[], seat: CallSeat): CallRoll[] {
  const own = ownRows(rolls, seat).filter((r) => WEAPON_KINDS.has(r.kind));
  if (own.at(-1)?.kind !== 'weapon') return [];
  let start = own.length - 1;
  while (start > 0 && own[start - 1]!.kind === 'weapon' && own[start - 1]!.weapon === null) {
    start -= 1;
  }
  return own.slice(start);
}

/**
 * A face's weapon type: the type at that face of the stock, while the stock has as many types as
 * the dice had faces; else the face's number (the stock changed since, its order is no longer the
 * dice's).
 */
function faceName(roll: CallRoll, stock: readonly ArmouryWeapon[], t: Translate): string {
  const type = roll.faces === stock.length && roll.face ? stock[roll.face - 1] : undefined;
  return type ? type.name : t('organizer.armoury.board.face', { n: roll.face ?? 0 });
}

/** One face of a weapon press: the weapon it gave, or "Rapier: none left". */
export function weaponFaceWords(
  roll: CallRoll,
  stock: readonly ArmouryWeapon[],
  t: Translate,
): string {
  return roll.weapon ?? t('organizer.armoury.board.noneLeft', { weapon: faceName(roll, stock, t) });
}

/** "Rapier: none left · again: Sidesword": every face of her last weapon press, in order. */
export function weaponPressWords(
  rolls: readonly CallRoll[],
  seat: CallSeat,
  stock: readonly ArmouryWeapon[],
  t: Translate,
): string {
  const faces = lastWeaponPress(rolls, seat).map((r) => weaponFaceWords(r, stock, t));
  return againWords(faces, 'organizer.armoury.board.weaponAgain', t);
}
