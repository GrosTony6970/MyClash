import { describe, expect, it } from 'vitest';
import { createExchangeSchema } from '../../matches/dto/matches.dto';
import { createTournamentSchema, updateTournamentSchema } from './events.dto';

/**
 * A button the hit's door refuses is refused when it is saved, on both doors that save one: the
 * scorekeeper never meets it in the middle of a bout.
 */
const clean = (value: unknown, label = 'Head') => ({
  buttons: { clean: [{ label, value, visible: true }] },
});
const afterblow = (attackerPts: unknown, defenderPts: unknown) => ({
  buttons: {
    afterblow: [{ label: 'Head', defenderLabel: 'Limb', attackerPts, defenderPts, visible: true }],
  },
});

const DOORS = {
  create: (scoringConfig: unknown) =>
    createTournamentSchema.safeParse({ name: 'Longsword', slug: 'longsword', scoringConfig })
      .success,
  update: (scoringConfig: unknown) => updateTournamentSchema.safeParse({ scoringConfig }).success,
};

/** Whether the pad's POST of a hit takes these points. */
const hitTaken = (firstStrikeValue: unknown, afterblowValue: unknown = null) =>
  createExchangeSchema.safeParse({
    clientUuid: '3f0b6a52-7a0e-4a55-9b57-0c8f6f2d8a11',
    sequence: 1,
    type: afterblowValue === null ? 'clean' : 'afterblow',
    occurredAt: '2026-12-30T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue,
    afterblowValue,
  }).success;

describe.each(Object.entries(DOORS))('the points of a button, on %s', (_door, takes) => {
  it.each([-1, 0, 1, 1.5, 10, 11])('a clean hit worth %s is saved only if a hit takes it', (n) => {
    expect(takes(clean(n))).toBe(hitTaken(n));
  });

  it.each([-1, 0, 0.5, 10, 11])('an afterblow worth %s is saved only if a hit takes it', (n) => {
    expect(takes(afterblow(1, n))).toBe(hitTaken(1, n));
    expect(takes(afterblow(n, 1))).toBe(hitTaken(n, 1));
  });

  it('says the bounds themselves: 1 to 10 for the first hit, 0 to 10 for the afterblow', () => {
    expect([0, 1, 10, 11].map((n) => takes(clean(n)))).toEqual([false, true, true, false]);
    expect([0, 10, 11].map((n) => takes(afterblow(1, n)))).toEqual([true, true, false]);
  });

  it('takes a name of 40 characters, or none, and refuses 41', () => {
    expect(['', 'x'.repeat(40), 'x'.repeat(41)].map((name) => takes(clean(1, name)))).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('lets a config with no buttons through as sent', () => {
    expect(takes({ afterblowMode: 'full' })).toBe(true);
    expect(takes({ display: { sideColors: { red: 'blue', blue: 'red' } } })).toBe(true);
  });
});

it('keeps the keys beside the buttons', () => {
  const sent = { scoringConfig: { afterblowMode: 'full', ...clean(3) } };
  expect(updateTournamentSchema.parse(sent)).toEqual(sent);
});
