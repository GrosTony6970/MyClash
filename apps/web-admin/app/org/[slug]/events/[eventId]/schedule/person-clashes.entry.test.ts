/**
 * One entry's own blocks at once (ruling 1144): "Yes, like her own page". Pool 1 is laid
 * 09:00–11:00 under a bar to 11:30, and the organiser drags Anna's quarter-final to 11:15. Her person
 * page says her Pool clashes with her Elimination; the board says it once, under the entry's name —
 * the Fighter's, or the team's, never once per member.
 */
import { describe, expect, it } from 'vitest';
import { poolBarKey } from '@myclash/schedule-core';
import { sideClashes, type PersonClashMatch } from './person-clashes';
import {
  ANNA,
  TZ,
  WORDS,
  at,
  bout,
  check,
  longswordBracket,
  longswordPool,
  lyonBout,
  rapierPool,
  side,
} from './person-clashes.fixtures';

const bars = (tournamentId: string, from: string, to: string) =>
  new Map([
    [poolBarKey(tournamentId, 1), [{ startMs: Date.parse(at(from)), endMs: Date.parse(at(to)) }]],
  ]);
const entries = (matches: PersonClashMatch[], poolBars = new Map()) =>
  sideClashes({ matches, poolBars, tz: TZ, words: WORDS });

const anna = { redSideId: 'reg-anna', redFighterName: 'Anna Roux' };
/** Pool 1 · Longsword Open, 09:00–11:00; Anna fights at 09:00. */
const pool1 = [
  longswordPool('LS1', '09:00', anna),
  ...['09:30', '10:00', '10:30', '10:50'].map((hhmm, i) => longswordPool(`LS${i + 2}`, hhmm)),
];
const annaQf = longswordBracket('QF1', '11:15', anna);

describe('sideClashes — one entry, two of its blocks', () => {
  it("finds Anna's Pool, stretched to its bar, over her own quarter-final", () => {
    const lines = entries([...pool1, annaQf], bars('t-ls', '09:00', '11:30'));
    expect(lines).toEqual([
      {
        personName: 'Anna Roux',
        matchA: 'Pool 1 · Longsword Open',
        matchB: 'Elimination · Longsword Open',
        matchIds: ['LS1', 'QF1'],
        time: '11:15',
      },
    ]);
    // Without the bar her Pool ends at 11:00: free at 11:15.
    expect(entries([...pool1, annaQf])).toEqual([]);
  });

  it("gives a team's Pool over its own bracket bout one line, under the team's name", () => {
    const lyon = { redFighterName: 'Lyon Blades' };
    const teamPool = [lyonBout('T1', '14:00', lyon), lyonBout('T2', '14:20', lyon)];
    const teamBracket = bout({
      id: 'TB1',
      scheduledAt: at('14:45'),
      liceId: 'lice-4',
      redSideId: 'team-lyon',
      redFighterName: 'Lyon Blades',
      phaseType: 'single_elim',
      phaseId: 'ph-team-elim',
      tournamentId: 't-team',
      tournamentName: 'Team Cup',
    });
    // Four members, each also on her own Registration far away: each is a person on two sides.
    const members = ['a', 'b', 'c', 'd'].map((n) => ({ personId: `p-${n}`, personName: `M ${n}` }));
    const own = members.map((m, i) =>
      rapierPool(`RP${i}`, '18:00', { redSideId: `reg-${m.personId}` }),
    );
    const matches = [...teamPool, teamBracket, ...own];
    const sides = [
      side('team-lyon', ...members),
      ...members.map((m) => side(`reg-${m.personId}`, m)),
    ];
    const poolBars = bars('t-team', '14:00', '15:00');

    const lines = [...entries(matches, poolBars), ...check(matches, sides, poolBars)];
    expect(lines.map((l) => [l.personName, l.matchA, l.matchB, l.time])).toEqual([
      ['Lyon Blades', 'Pool A · Team Cup', 'Elimination · Team Cup', '14:45'],
    ]);
  });

  it('never meets a block with its own bouts, under its bar too', () => {
    expect(entries(pool1, bars('t-ls', '09:00', '11:30'))).toEqual([]);
  });

  it('says a bout pair across two blocks once, as the block pair', () => {
    // Her Pool bout at 11:20 runs into her quarter-final at 11:15: two bouts, and two blocks.
    const late = longswordPool('LS9', '11:20', { blueSideId: 'reg-anna' });
    const lines = entries([...pool1, late, annaQf]);
    expect(lines.map((l) => [l.matchA, l.matchB])).toEqual([
      ['Pool 1 · Longsword Open', 'Elimination · Longsword Open'],
    ]);
  });

  it('says once a bronze bout she won after her loss that meets her Pool bout', () => {
    // Out at the semi-final (10:00), she wins the bronze at 11:20 as her Pool bout runs: her
    // bracket ends with the bronze, so the bronze is inside it and the block pair says it.
    const lines = entries([
      longswordPool('LS1', '09:00', anna),
      longswordPool('LS2', '11:20', { blueSideId: 'reg-anna' }),
      longswordBracket('SF1', '10:00', {
        ...anna,
        status: 'completed',
        outcome: { red: 'loss', blue: 'win' },
      }),
      longswordBracket('BR1', '11:20', {
        ...anna,
        liceId: 'lice-2',
        status: 'completed',
        outcome: { red: 'win', blue: 'loss' },
      }),
    ]);
    expect(lines.map((l) => [l.personName, l.matchA, l.matchB, l.time])).toEqual([
      ['Anna Roux', 'Pool 1 · Longsword Open', 'Elimination · Longsword Open', '10:00'],
    ]);
  });

  it('keeps two of her bouts at once inside one block as the bout line', () => {
    const twin = longswordPool('LS1b', '09:00', { liceId: 'lice-2', blueSideId: 'reg-anna' });
    expect(entries([...pool1, twin]).map((l) => [l.matchA, l.matchB])).toEqual([['LS1', 'LS1b']]);
  });
});

/**
 * Two of her sides in one block (two teams of one Team Cup bracket): each side keeps its own span.
 * Team one is out at 10:10; team two still has a bout at 13:00, so she is in the bracket at noon.
 */
describe('personClashes — two of her sides in one block', () => {
  const bracket = (id: string, hhmm: string, over: Partial<PersonClashMatch>) =>
    bout({
      id,
      scheduledAt: at(hhmm),
      phaseType: 'single_elim',
      phaseId: 'ph-team-elim',
      tournamentId: 't-team',
      tournamentName: 'Team Cup',
      ...over,
    });
  const matches = [
    bracket('E1', '10:00', {
      redSideId: 'team-one',
      status: 'completed',
      outcome: { red: 'loss', blue: 'win' },
    }),
    bracket('E2', '13:00', { redSideId: 'team-two', liceId: 'lice-2' }),
    rapierPool('RP1', '12:00', { redSideId: 'reg-anna' }),
  ];

  it.each([
    ['team one', ['team-one', 'team-two']],
    ['team two', ['team-two', 'team-one']],
  ])('keeps the side that is still in when the list names %s first', (_, teams) => {
    const lines = check(matches, [
      ...teams.map((team) => side(team, ANNA)),
      side('reg-anna', ANNA),
    ]);
    expect(lines.map((l) => [l.matchA, l.matchB, l.time])).toEqual([
      ['Elimination · Team Cup', 'Pool 1 · Rapier Open', '12:00'],
    ]);
  });

  it('says the bracket over her Pool once when both her teams are still in, tinting both bouts', () => {
    // Team one has not fought yet: both sides hold the whole bracket, 10:00–13:10.
    const bothIn = [{ ...matches[0]!, status: 'scheduled', outcome: null }, ...matches.slice(1)];
    const lines = check(bothIn, [
      side('team-one', ANNA),
      side('team-two', ANNA),
      side('reg-anna', ANNA),
    ]);
    expect(lines).toEqual([
      {
        personName: 'Anna Roux',
        matchA: 'Elimination · Team Cup',
        matchB: 'Pool 1 · Rapier Open',
        matchIds: ['E1', 'RP1', 'E2'],
        time: '12:00',
      },
    ]);
  });

  it('reads one bout she holds on both sides as one place, not a clash with itself', () => {
    const both = bracket('E3', '15:00', { redSideId: 'team-one', blueSideId: 'team-two' });
    expect(check([both], [side('team-one', ANNA), side('team-two', ANNA)])).toEqual([]);
  });
});
