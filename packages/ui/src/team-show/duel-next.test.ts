import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, DeclaredOrders, OnPisteRow } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { TvBout } from './bout';
import { duelNextOnTv } from './duel-next';
import { nextOnTv } from './survivor';

/**
 * "next" on a duel bout (slice 6 plan, call 28; rulings 1239, 1243, 1256, 1308): the pre-choice of
 * "Who fights?" for the next duel. Lyon (red: Anna 1, Ben 2, Chloé 3) meets Paris (blue: Xavier 1,
 * Yann 2, Zoé 3) in a Pool of 3 duels.
 */
const member = (name: string, position: number) => ({ teamSlotId: name, position, name });
const LYON: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Chloé', 3)],
};
const PARIS: BoutTeam = {
  size: 3,
  members: [member('Xavier', 1), member('Yann', 2), member('Zoé', 3)],
};

const duels = (pool: number, bracket = pool): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: pool, fightAll: true },
    bracket: { count: bracket, fightAll: false },
    finals: { count: bracket, fightAll: false },
  },
});

let turn = 0;
const pick = (teamId: string, duel: number | null, position: number, who: string): OnPisteRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: who,
  name: who,
  removed: false,
  occurredAt: `2026-12-08T10:00:${String(turn).padStart(2, '0')}.000Z`,
  voided: false,
  duel,
});

const bout = (lineups: OnPisteRow[], more: Partial<TvBout> = {}): TvBout => ({
  matchFormat: duels(3),
  phaseType: 'pool',
  matchNumberLabel: 'L1-P1-M02',
  currentRound: 1,
  bestOf: 3,
  redSideId: 'lyon',
  blueSideId: 'paris',
  redTeam: LYON,
  blueTeam: PARIS,
  lineups,
  orders: null,
  awaitingRoundAdvance: false,
  ...more,
});

/** Who the TV names: a member's row, else the number. */
const named = (b: TvBout, color: 'red' | 'blue') => {
  const next = nextOnTv(b, [], color);
  return next === null ? null : (next.name ?? `seat ${next.position}`);
};

const DUEL_1 = () => [pick('lyon', 1, 1, 'Anna'), pick('paris', 1, 1, 'Xavier')];
const DUEL_2 = () => [pick('lyon', 2, 2, 'Ben'), pick('paris', 2, 2, 'Yann')];

describe('"next" on a duel bout', () => {
  it('during duel 1: Ben and Yann, duel 2’s', () => {
    const b = bout(DUEL_1());
    expect(named(b, 'red')).toBe('Ben');
    expect(named(b, 'blue')).toBe('Yann');
    expect(duelNextOnTv(b, 'red')).toEqual({ position: 2, teamSlotId: 'Ben' });
  });

  it('at the break after duel 2: duel 3’s, Chloé and Zoé', () => {
    const b = bout([...DUEL_1(), ...DUEL_2()], { currentRound: 2, awaitingRoundAdvance: true });
    expect(named(b, 'red')).toBe('Chloé');
    expect(named(b, 'blue')).toBe('Zoé');
  });

  it('after the last regular duel: none; the extra duel names none either (ruling 1308)', () => {
    const third = [pick('lyon', 3, 3, 'Chloé'), pick('paris', 3, 3, 'Zoé')];
    const b = bout([...DUEL_1(), ...DUEL_2(), ...third], { currentRound: 3 });
    expect(named(b, 'red')).toBeNull();
    // A bracket of 2, level at 1–1 after duel 2: the extra duel is any member's.
    const level = bout([...DUEL_1(), ...DUEL_2()], {
      phaseType: 'single_elim',
      matchNumberLabel: 'SF1',
      matchFormat: duels(3, 2),
      bestOf: 2,
      currentRound: 2,
      awaitingRoundAdvance: true,
    });
    expect(named(level, 'red')).toBeNull();
    expect(duelNextOnTv(level, 'blue')).toBeNull();
    // Still none once "Who fights?" wrote the extra duel's pair, before "Start the extra duel".
    const confirmed = { ...level, lineups: [...DUEL_1(), ...DUEL_2(), pick('lyon', 3, 1, 'Anna')] };
    expect(named(confirmed, 'red')).toBeNull();
    // A regular duel's pair written at the break is named: the duel's own pick (call 28, step 1).
    const written = bout([...DUEL_1(), ...DUEL_2(), pick('lyon', 3, 1, 'Anna')], {
      currentRound: 2,
    });
    expect(named(written, 'red')).toBe('Anna');
  });

  it('Anna late, Ben fought duel 1: duel 2 names Anna, who has not fought', () => {
    const b = bout([pick('lyon', 1, 2, 'Ben'), pick('paris', 1, 1, 'Xavier')]);
    expect(named(b, 'red')).toBe('Anna');
  });

  it('Lyon’s Order 3, 1, 2, at the break after duel 1: Anna (place 2), not place 1', () => {
    // Chloé, place 1, was late: Ben fought duel 1 on his own number 2.
    const order: DeclaredOrders = {
      clientUuid: 'pair-1',
      recordedAt: '2026-12-08T09:58:00.000Z',
      teams: [
        {
          teamId: 'lyon',
          places: [
            { position: 3, teamSlotId: 'Chloé' },
            { position: 1, teamSlotId: 'Anna' },
            { position: 2, teamSlotId: 'Ben' },
          ].map((place) => ({ ...place, name: place.teamSlotId, removed: false })),
        },
      ],
    };
    const rows = [pick('lyon', 1, 2, 'Ben'), pick('paris', 1, 1, 'Xavier')];
    const at = { orders: order, awaitingRoundAdvance: true };
    expect(named(bout(rows, at), 'red')).toBe('Anna');
    // The same break on a relay bout names place 1, Chloé (ruling 1256): the case differs.
    const relay = rows.map((row) => ({ ...row, duel: null }));
    expect(
      named(bout(relay, { ...at, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG, bestOf: 3 }), 'red'),
    ).toBe('Chloé');
  });

  it('a relay bout keeps the change rule: Anna on, next Ben', () => {
    const relay = [pick('lyon', null, 1, 'Anna'), pick('paris', null, 1, 'Xavier')];
    const b = bout(relay, { matchFormat: DEFAULT_MATCH_FORMAT_CONFIG, bestOf: 1 });
    expect(named(b, 'red')).toBe('Ben');
  });

  it('line-ups or the pair not read: none', () => {
    expect(duelNextOnTv(bout('unknown' as never), 'red')).toBeNull();
    expect(duelNextOnTv(bout(DUEL_1(), { orders: 'unknown' }), 'red')).toBeNull();
  });
});
