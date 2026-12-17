import { describe, expect, it } from 'vitest';
import { facesOf, WEAPON_FACES_PER_SEAT } from './armoury-dice';

/** The dice (armoury plan, Task 3.3; ruling 1409). */
describe('facesOf', () => {
  it('gives as many faces as asked, each on the dice, every face present', () => {
    const faces = facesOf(500, 5);
    expect(faces).toHaveLength(500);
    expect(faces.every((f) => Number.isInteger(f) && f >= 1 && f <= 5)).toBe(true);
    expect(new Set(faces)).toEqual(new Set([1, 2, 3, 4, 5]));
  });

  it('rolls a dice of one face as 1, and sends 200 faces a weapon roll', () => {
    expect(facesOf(3, 1)).toEqual([1, 1, 1]);
    expect(WEAPON_FACES_PER_SEAT).toBe(200);
  });
});
