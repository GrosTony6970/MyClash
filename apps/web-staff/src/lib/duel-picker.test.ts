/**
 * "Who fights?" (slice 6, calls 28 and 30; rulings 1242, 1243, 1308, 723): every named side is
 * asked at each duel's Start, on the default of `duelDefaultOf`, with each member who fought
 * another duel marked; and the one place a Start's occasion is built. Pure: the tablet's side is
 * `hooks/fighter-picker-taps.duels.test.ts`.
 *
 * Lyon: Anna 1, Ben 2, Chloé 3, David a Reserve. Paris: Xavier 1, Yann 2, Zoé 3. Nantes: Emma 1,
 * Farid 2, seat 3 empty. Lille: 3 seats, no names.
 */
import {
  bestOfPlan,
  chainAllowsLevelEnd,
  DEFAULT_MATCH_FORMAT_CONFIG,
  type MatchFormatConfig,
} from '@myclash/types';
import type { BoutTeam, DeclaredOrders } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import type { UnionRow } from '../offline/kept-lineups';
import { NO_FIGHTER, lostOf, nobodyMayLose, startOccasion } from './duel-picker';
import {
  changesOf,
  isAnswered,
  numberFor,
  questionOf,
  type WhoStartsOccasion,
  type WhoStartsQuestion,
} from './fighter-picker';

const LYON = 'team-lyon';
const PARIS = 'team-paris';

const member = (name: string, position: number | null) => ({
  teamSlotId: `slot-${name}`,
  position,
  name,
});

const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [member('anna', 1), member('ben', 2), member('chloe', 3), member('david', null)],
};
const PARIS_TEAM: BoutTeam = {
  size: 3,
  members: [member('xavier', 1), member('yann', 2), member('zoe', 3)],
};
const NANTES_TEAM: BoutTeam = { size: 3, members: [member('emma', 1), member('farid', 2)] };
const LILLE_TEAM: BoutTeam = { size: 3, members: [] };

const bout = (blueTeam: BoutTeam, blueName = 'Paris'): MatchInfo => ({
  ...TEAM_BOUT,
  redTeam: LYON_TEAM,
  blueTeam,
  blueFighterName: blueName,
});
const LYON_PARIS = bout(PARIS_TEAM);

const BASE = Date.parse('2026-12-08T10:00:00.000Z');
let turn = 0;
/** A pick of `duel` for `teamId`, at its number. */
const pick = (teamId: string, duel: number, position: number, name: string): UnionRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: `slot-${name}`,
  name,
  removed: false,
  occurredAt: new Date(BASE + turn * 1000).toISOString(),
  voided: false,
  duel,
});

const duel = (n: number, rounds = 3) => ({ kind: 'duel', duel: n, rounds }) as const;

/** Lyon's Order: `places` as [number, member]. */
const lyonOrder = (places: [number, string][]): DeclaredOrders => ({
  clientUuid: 'pair',
  recordedAt: '2026-12-08T09:00:00.000Z',
  teams: [
    {
      teamId: LYON,
      places: places.map(([position, name]) => ({
        position,
        teamSlotId: `slot-${name}`,
        name,
        removed: false,
      })),
    },
  ],
});

const sideOf = (question: WhoStartsQuestion | null, corner: 'red' | 'blue') =>
  question?.sides.find((side) => side.corner === corner);

describe('"Who fights?" for a duel', () => {
  it('Lyon–Paris duel 2 after Anna–Xavier: both asked, Ben and Yann chosen, Anna fought duel 1', () => {
    const rows = [pick(LYON, 1, 1, 'anna'), pick(PARIS, 1, 1, 'xavier')];

    const question = questionOf(LYON_PARIS, rows, duel(2), {}, null);

    expect(sideOf(question, 'red')).toMatchObject({ chosen: 'seat-2', fought: { 'seat-1': 1 } });
    expect(sideOf(question, 'blue')).toMatchObject({ chosen: 'seat-2', fought: { 'seat-1': 1 } });
    // "Start round 2" opens on who is on: Anna.
    expect(
      sideOf(questionOf(LYON_PARIS, rows, { kind: 'round', round: 2 }, {}, null), 'red'),
    ).toMatchObject({ chosen: 'seat-1' });
  });

  it('the extra duel (rounds 4, duel 5): nothing chosen, nobody fought', () => {
    const rows = [
      pick(LYON, 1, 1, 'anna'),
      pick(LYON, 2, 2, 'ben'),
      pick(LYON, 3, 3, 'chloe'),
      pick(LYON, 4, 4, 'david'),
    ];

    const lyon = sideOf(questionOf(LYON_PARIS, rows, duel(5, 4), {}, null), 'red');

    expect(lyon?.chosen).toBeNull();
    // `toEqual`: an object matches `{}` under `toMatchObject` whatever it holds.
    expect(lyon?.fought).toEqual({});
  });

  it('Nantes duel 3, its seat 3 empty and no Reserve: nothing chosen', () => {
    const nantes = 'team-paris';
    const rows = [pick(nantes, 1, 1, 'emma'), pick(nantes, 2, 2, 'farid')];

    const side = sideOf(questionOf(bout(NANTES_TEAM, 'Nantes'), rows, duel(3), {}, null), 'blue');

    expect(side).toMatchObject({ chosen: null, fought: { 'seat-1': 1, 'seat-2': 2 } });
  });

  it('call 47: Nantes, 4 duels, its seat 3 empty: "Fighter 3" in duel 3 and the extra duel only', () => {
    const keysIn = (n: number) =>
      sideOf(
        questionOf(bout(NANTES_TEAM, 'Nantes'), [], duel(n, 4), {}, null),
        'blue',
      )?.entries.map((entry) => entry.key);

    expect(keysIn(3)).toEqual(['seat-1', 'seat-2', 'seat-3']);
    expect(keysIn(4)).toEqual(['seat-1', 'seat-2']);
    expect(keysIn(5)).toEqual(['seat-1', 'seat-2', 'seat-3']);
  });

  it('Lille, with no names, is never asked; the named side alone is (ruling 723)', () => {
    const question = questionOf(bout(LILLE_TEAM, 'Lille'), [], duel(1), {}, null);

    expect(question?.sides.map((side) => side.corner)).toEqual(['red']);
  });

  it('an Order 3, 1, 2: duel 1 is Chloé', () => {
    const order = lyonOrder([
      [3, 'chloe'],
      [1, 'anna'],
      [2, 'ben'],
    ]);

    expect(sideOf(questionOf(LYON_PARIS, [], duel(1), {}, order), 'red')?.chosen).toBe('seat-3');
  });

  it('a side with a duel-1 row already is still asked, on its own pick', () => {
    const rows = [pick(LYON, 1, 2, 'ben')];

    // The bout's Start skips a side that has a line-up; duel 1 asks it.
    expect(questionOf(LYON_PARIS, rows, { kind: 'start' }, {}, null)?.sides).toHaveLength(1);
    const question = questionOf(LYON_PARIS, rows, duel(1), {}, null);
    expect(question?.sides.map((side) => side.corner)).toEqual(['red', 'blue']);
    expect(sideOf(question, 'red')?.chosen).toBe('seat-2');
  });

  it("the number a Reserve is shown is the number written: David takes duel 3 as 3, not the Order's 2", () => {
    const order = lyonOrder([
      [1, 'anna'],
      [2, 'david'],
      [3, 'chloe'],
    ]);
    const rows = [pick(LYON, 1, 1, 'anna'), pick(LYON, 2, 2, 'ben')];
    const lyon = sideOf(questionOf(LYON_PARIS, rows, duel(3), {}, order), 'red')!;
    const david = lyon.entries.find((entry) => entry.teamSlotId === 'slot-david')!;

    // The write's side, through Confirm: `fighter-picker-taps.duels.test.ts`.
    expect(numberFor(lyon, david)).toBe(3);
  });

  it("each pick carries the occasion's duel and the plan's regular duels", () => {
    const question = questionOf(LYON_PARIS, [], duel(2, 4), {}, null)!;

    expect(changesOf(question, { red: 'seat-2', blue: 'seat-3' })).toEqual([
      expect.objectContaining({ teamId: LYON, teamSlotId: 'slot-ben', duel: 2, rounds: 4 }),
      expect.objectContaining({ teamId: PARIS, teamSlotId: 'slot-zoe', duel: 2, rounds: 4 }),
    ]);
  });

  it('a pick outside duels carries no duel', () => {
    const question = questionOf(LYON_PARIS, [], { kind: 'start' }, {}, null)!;

    const [lyon] = changesOf(question, { red: 'seat-1', blue: 'seat-1' });
    expect(lyon).not.toHaveProperty('duel');
    expect(lyon).not.toHaveProperty('rounds');
  });
});

describe('startOccasion: the one place a Start asks from', () => {
  it('a duel plan asks for duel N of its regular duels', () => {
    const plan = { rounds: 4, fightAll: true, extra: false, duels: true };

    expect(startOccasion(plan, 1, false)).toEqual({ kind: 'duel', duel: 1, rounds: 4 });
    expect(startOccasion(plan, 5, false)).toEqual({ kind: 'duel', duel: 5, rounds: 4 });
  });

  it('a best-of asks "Who starts?", then "Who starts round N?" from round 2', () => {
    expect(startOccasion(bestOfPlan(3), 1, false)).toEqual({ kind: 'start' });
    expect(startOccasion(bestOfPlan(3), 2, false)).toEqual({ kind: 'round', round: 2 });
  });

  it('a single bout asks "Who starts?"', () => {
    expect(startOccasion(bestOfPlan(1), 1, false)).toEqual({ kind: 'start' });
  });

  it('call 31: the extra duel says when its chain allows a level end; a regular duel never needs it', () => {
    const plan = { rounds: 4, fightAll: false, extra: true, duels: true };

    expect(startOccasion(plan, 5, true)).toEqual({
      kind: 'duel',
      duel: 5,
      rounds: 4,
      levelEnd: true,
    });
    expect(startOccasion(plan, 4, true)).toEqual({ kind: 'duel', duel: 4, rounds: 4 });
    expect(startOccasion(bestOfPlan(3), 2, true)).toEqual({ kind: 'round', round: 2 });
  });
});

describe('call 31: the extra duel of a bracket, as "Start the extra duel" asks it', () => {
  const plan = { rounds: 3, fightAll: false, extra: true, duels: true };
  const chain = (bracket: MatchFormatConfig['levelAtTime']['bracket']): MatchFormatConfig => ({
    ...DEFAULT_MATCH_FORMAT_CONFIG,
    levelAtTime: { ...DEFAULT_MATCH_FORMAT_CONFIG.levelAtTime, bracket },
  });
  /** `usePadRounds`' own ask: the phase's chain, through the server's test. */
  const extraOf = (format: MatchFormatConfig) =>
    startOccasion(plan, 4, chainAllowsLevelEnd(format, 'single_elim', 'B1-M1'));

  it('a chain with no draw: nobody may not end it', () => {
    const extra = extraOf(chain([{ kind: 'sudden_death' }]));
    expect(extra).toEqual({ kind: 'duel', duel: 4, rounds: 3 });
    expect(nobodyMayLose(extra as { duel: number; rounds: number })).toBe(false);
  });

  it('a chain that holds a draw: it may end drawn', () => {
    const extra = extraOf(chain([{ kind: 'draw' }]));
    expect(extra).toEqual({ kind: 'duel', duel: 4, rounds: 3, levelEnd: true });
  });
});

describe('"Duel lost: no Fighter" (B4; Q2): an answer of "Who fights?"', () => {
  const question = (occasion: WhoStartsOccasion) => questionOf(LYON_PARIS, [], occasion, {}, null)!;

  it('answers its side: Confirm may go, and the side writes no row', () => {
    const asked = question(duel(3));
    const picks = { red: 'seat-3', blue: NO_FIGHTER };

    expect(isAnswered(asked, picks)).toBe(true);
    expect(changesOf(asked, picks).map((pick) => pick.teamId)).toEqual([LYON]);
    expect(lostOf(asked, picks)).toEqual({ lost: 'blue', duel: 3 });
  });

  it('both sides: a drawn duel in a regular duel', () => {
    const picks = { red: NO_FIGHTER, blue: NO_FIGHTER };

    expect(isAnswered(question(duel(2)), picks)).toBe(true);
    expect(lostOf(question(duel(2)), picks)).toEqual({ lost: 'both', duel: 2 });
  });

  it('both sides in the extra duel: only where its chain allows a level end (call 31)', () => {
    const picks = { red: NO_FIGHTER, blue: NO_FIGHTER };
    const extra = { kind: 'duel', duel: 4, rounds: 3 } as const;

    expect(isAnswered(question(extra), picks)).toBe(false);
    expect(isAnswered(question({ ...extra, levelEnd: true }), picks)).toBe(true);
    expect(nobodyMayLose(extra)).toBe(false);
    expect(nobodyMayLose(duel(3))).toBe(true);
  });

  it('is no answer outside a duel: a relay Start still waits for a pick', () => {
    const start = question({ kind: 'start' });
    const picks = { red: NO_FIGHTER, blue: 'seat-1' };

    expect(isAnswered(start, picks)).toBe(false);
    expect(lostOf(start, picks)).toBeNull();
  });

  it('no side answered so: no loss', () => {
    expect(lostOf(question(duel(2)), { red: 'seat-2', blue: 'seat-2' })).toBeNull();
  });
});
