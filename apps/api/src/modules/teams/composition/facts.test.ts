/**
 * The one builder of a team's facts (slice 7a, Call 6): the one rule of "taken", the Clubs, and
 * the most duels of the Tournament's series, read leniently.
 */
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { mostDuelsOf } from '@myclash/types';
import type * as Types from '@myclash/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { warningsOf } from '../../../common/testing/quiet-failed-calls';
import { teamFactsOf, toRateOf, type TeamFactsInput } from './facts';

// The real function, watched: a Tournament with no series must never reach it.
vi.mock('@myclash/types', async (importOriginal) => {
  const real = await importOriginal<typeof Types>();
  return { ...real, mostDuelsOf: vi.fn(real.mostDuelsOf) };
});

beforeEach(() => {
  vi.mocked(mostDuelsOf).mockClear();
});

const lyon = (over: Partial<TeamFactsInput> = {}): TeamFactsInput => ({
  tournament: { weapon: 'rapier', ruleset_config: null },
  size: 3,
  seats: [
    { position: 2, personId: 'ben' },
    { position: 1, personId: 'anna' },
  ],
  reserves: ['david'],
  frozen: [],
  fresh: new Map(),
  ...over,
});

const ratingsOf = (input: TeamFactsInput) =>
  teamFactsOf(input).members.map((member) => [member.personId, member.rating]);

describe('a rating taken (Call 6)', () => {
  it('Anna rated in longsword while the Tournament fights rapier: not taken, and she is to rate', () => {
    const input = lyon({
      frozen: [
        { personId: 'anna', weapon: 'longsword', rating: 1490 },
        { personId: 'ben', weapon: 'rapier', rating: 1300 },
        { personId: 'david', weapon: 'rapier', rating: null },
      ],
    });
    expect(ratingsOf(input)).toEqual([
      ['anna', { taken: false }],
      ['ben', { taken: true, rating: 1300 }],
      ['david', { taken: true, rating: null }],
    ]);
    expect(toRateOf(teamFactsOf(input))).toEqual(['anna']);
  });

  it('a rating this save sends is taken with its value, over a frozen row; a sent null is unrated', () => {
    const input = lyon({
      frozen: [{ personId: 'anna', weapon: 'rapier', rating: 1490 }],
      fresh: new Map([
        ['anna', 1600],
        ['ben', null],
      ]),
    });
    expect(ratingsOf(input)).toEqual([
      ['anna', { taken: true, rating: 1600 }],
      ['ben', { taken: true, rating: null }],
      ['david', { taken: false }],
    ]);
  });

  it('no weapon: no frozen row is taken', () => {
    const input = lyon({
      tournament: { weapon: null, ruleset_config: null },
      frozen: [{ personId: 'anna', weapon: 'rapier', rating: 1490 }],
    });
    expect(teamFactsOf(input).weapon).toBeNull();
    expect(toRateOf(teamFactsOf(input))).toEqual(['anna', 'ben', 'david']);
  });
});

describe('the members and their Clubs', () => {
  it('the Slot holders by Slot number, then the Reserves; no Clubs map: every Club null', () => {
    expect(
      teamFactsOf(lyon()).members.map(({ personId, position, clubId }) => [
        personId,
        position,
        clubId,
      ]),
    ).toEqual([
      ['anna', 1, null],
      ['ben', 2, null],
      ['david', null, null],
    ]);
  });

  it('a Clubs map gives each member hers; a member not in it has none', () => {
    const clubs = new Map([
      ['anna', 'lyon-amhe'],
      ['david', 'paris-escrime'],
    ]);
    expect(teamFactsOf(lyon({ clubs })).members.map((member) => member.clubId)).toEqual([
      'lyon-amhe',
      null,
      'paris-escrime',
    ]);
  });
});

describe('the most duels of the series (ruling 1316)', () => {
  const withFormat = (matchFormat: unknown) =>
    teamFactsOf(lyon({ tournament: { weapon: 'rapier', ruleset_config: { matchFormat } } }));

  it('a series of 4 duels in the Pools: 4', () => {
    const facts = withFormat({
      teamDuels: { pool: { count: 4 }, bracket: { count: 3 }, finals: { count: 3 } },
    });
    expect(facts.mostDuels).toBe(4);
    expect(mostDuelsOf).toHaveBeenCalledTimes(1);
  });

  it('an archive restored raw with a damaged format: null, no throw; the cap counts the seats', () => {
    const said = warningsOf('TeamFacts');
    // The format reader throws on this one (`'x'` alone would give the defaults).
    expect(() => normalizeMatchFormatConfig({ teamDuels: 'x' })).toThrow();
    expect(withFormat({ teamDuels: 'x' }).mostDuels).toBeNull();
    // Said aloud: the count is in the cap's rule key.
    expect(said()).toEqual([
      "a Tournament's stored match format does not parse: the team rating cap counts the seats only",
    ]);
  });

  it('one read, four builds of its facts (a roster save): one warning; the next read warns again', () => {
    const said = warningsOf('TeamFacts');
    const read = { weapon: 'rapier', ruleset_config: { matchFormat: { teamDuels: 'x' } } };
    for (let build = 0; build < 4; build += 1) {
      expect(teamFactsOf(lyon({ tournament: read })).mostDuels).toBeNull();
    }
    expect(said()).toHaveLength(1);
    // The next read fetches the same stored format as a new object.
    teamFactsOf(lyon({ tournament: structuredClone(read) }));
    expect(said()).toHaveLength(2);
  });

  it('no series of duels: null, and the most duels are never asked', () => {
    // A format that parses: the null below is not the `catch`'s.
    expect(normalizeMatchFormatConfig({ pointCap: 5 }).teamDuels).toBeUndefined();
    expect(withFormat({ pointCap: 5 }).mostDuels).toBeNull();
    expect(teamFactsOf(lyon()).mostDuels).toBeNull();
    expect(mostDuelsOf).not.toHaveBeenCalled();
  });
});
