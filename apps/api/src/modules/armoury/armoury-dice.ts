import { randomInt } from 'node:crypto';

/**
 * The dice of the Armoury (rulings 1407-1410; spec "One owner": picking a face). The server only,
 * `crypto.randomInt`; no seed is kept: the saved rolls are the record. The database function
 * decides what a face gives (`armoury_roll`, migration 0325), so this picks numbers and nothing else.
 */

/**
 * Faces sent with one Fighter's weapon roll. A face of a type with none left is rolled again in the
 * same press, so the press sends many: 200 makes running out on a rack that still holds a weapon a
 * chance below one in 10^17 (one type left of 20), and that case is retried once (the service).
 */
export const WEAPON_FACES_PER_SEAT = 200;

/** `count` faces of a dice of `faces` faces (at least 1: an Armoury is never empty). */
export function facesOf(count: number, faces: number): number[] {
  return Array.from({ length: count }, () => randomInt(1, faces + 1));
}
