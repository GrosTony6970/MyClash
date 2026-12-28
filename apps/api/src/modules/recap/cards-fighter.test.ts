/**
 * The cards of a Fighter (rulings 1904, 1915, 1917), over rows already read: Léa Fontaine at the "Open des Deux
 * Rives". She is the red side unless the case says so. What is made of the Exchanges: `cards-fighter.sheets.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { herBoutsOf, peopleMetOf, placeableOf, placeCandidateOf, winsOf } from './cards-fighter';
import {
  asBlue,
  entryIn,
  fought,
  inBracket,
  inRounds,
  LONGSWORD,
  met,
  SABRE,
} from './fighter.fixtures';
import type { HerBoutRow, HerEntryRow } from './fighter-reads';
import { bestWinOf, placesCard } from './pick-cards';

const ENTRIES = [LONGSWORD, SABRE];
const inSabre = { red_registration_id: SABRE.id };

describe('the places', () => {
  type Placing = [place: number, of: number] | null;
  const ranking = (entry: HerEntryRow, placing: Placing) => ({
    byEntrantId: new Map(
      placing
        ? [[entry.id, { place: placing[0], totalRanked: placing[1], resultKind: 'pool' as const }]]
        : [],
    ),
  });
  /** Each entry with its place, over these bouts. */
  const cardOf = (rows: HerBoutRow[], ...places: [HerEntryRow, Placing][]) => {
    const bouts = herBoutsOf(
      places.map(([entry]) => entry),
      rows,
    );
    return placesCard(
      places
        .filter(([entry]) => placeableOf([entry], bouts).length > 0)
        .flatMap(([entry, place]) => placeCandidateOf(entry, bouts, ranking(entry, place)) ?? []),
    );
  };
  const longsword = fought('m-1', [0, 5]);
  const sabre = fought('m-2', [5, 0], inSabre);

  it('the last place is on the card too (ruling 1904)', () => {
    expect(cardOf([longsword], [LONGSWORD, [42, 42]])).toEqual({
      kind: 'places',
      best: {
        tournament: 'Longsword Open',
        weapon: 'Longsword',
        team: null,
        place: 42,
        of: 42,
        reached: { token: null, pool: 'Pool 3', bronze: false },
      },
      others: [],
    });
  });

  it('twelfth with the longsword and third with the sabre: the sabre is the large one', () => {
    const card = cardOf([longsword, sabre], [LONGSWORD, [12, 42]], [SABRE, [3, 9]]);
    expect(card?.best).toMatchObject({ weapon: 'Sabre', place: 3, of: 9 });
    expect(card?.others).toMatchObject([{ weapon: 'Longsword', place: 12, of: 42 }]);
  });

  it('fifth of 9 and fifth of 42: the one of 42', () => {
    const card = cardOf([longsword, sabre], [SABRE, [5, 9]], [LONGSWORD, [5, 42]]);
    expect(card?.best.of).toBe(42);
  });

  it('not decided: how far she went, the bouts she lost included', () => {
    const card = cardOf([fought('m-quarter', [2, 5], inBracket(1)), longsword], [LONGSWORD, null]);
    expect(card?.best).toMatchObject({
      place: null,
      of: null,
      reached: { token: 'QF', pool: null, bronze: false },
    });
  });

  it('in the Swiss rounds: the last one she fought', () => {
    const swiss = (id: string, round_number: number) =>
      fought(id, [5, 1], {
        phases: { type: 'swiss', config_json: {} },
        pools: null,
        swiss_rounds: { round_number },
        started_at: `2026-12-26T1${round_number}:00:00Z`,
      });
    const card = cardOf([swiss('m-b', 2), swiss('m-a', 1)], [LONGSWORD, null]);
    expect(card?.best.reached).toEqual({ token: 'S2', pool: null, bronze: false });
  });

  it('with neither a place nor a round it is left out', () => {
    const byHand = fought('m-1', [5, 1], { ...inBracket(1), bracket_slots: null });
    expect(cardOf([byHand], [LONGSWORD, null])).toBeUndefined();
  });

  it('a Tournament she was disqualified from is not said (ruling 1925)', () => {
    const out = entryIn('Longsword', 'disqualified');
    const card = cardOf([longsword, sabre], [out, [41, 42]], [SABRE, [4, 9]]);
    expect(card?.best).toMatchObject({ weapon: 'Sabre', place: 4 });
    expect(card?.others).toEqual([]);
    expect(cardOf([longsword], [out, [41, 42]])).toBeUndefined();
  });

  it('nor one she did not fight in, whatever its ranking holds', () => {
    const gaveUp = fought('m-1', [0, 5], { started_at: null, end_reason: 'forfeit' });
    expect(cardOf([gaveUp], [LONGSWORD, [42, 42]])).toBeUndefined();
  });
});

describe('the best win', () => {
  const bestOf = (...rows: HerBoutRow[]) => bestWinOf(winsOf(herBoutsOf(ENTRIES, rows)))?.card;
  const pool = fought('m-pool', [7, 0]);

  it('a semi-final won 5–4, not the Pool bout won 7–0', () => {
    expect(bestOf(pool, fought('m-semi', [5, 4], inBracket(2)))).toEqual({
      kind: 'bestWin',
      weapon: 'Longsword',
      team: null,
      hers: 5,
      other: 4,
      stage: { token: 'SF', pool: null, bronze: false },
      at: '2026-12-26T09:00:00Z',
      line: null,
    });
  });

  it('the bout for third place is not called the final', () => {
    const third = { ...inBracket(3), bracket_slots: { round: 3, position: 2 } };
    expect(bestOf(fought('m-1', [5, 4], third))?.stage).toEqual({
      token: 'F',
      pool: null,
      bronze: true,
    });
    expect(bestOf(fought('m-1', [5, 4], inBracket(3)))?.stage?.bronze).toBe(false);
  });

  describe('in a double elimination', () => {
    // Winners' rounds 1 to 3, losers' rounds 4 to 7, then the grand final.
    const gold = { bracketSize: 8, wbRounds: 3, lbRounds: 4, secondChanceTarget: 'gold' };
    // Losers' rounds 4 to 6: the last one is the bout for third place.
    const bronze = { ...gold, lbRounds: 3, secondChanceTarget: 'bronze', bronzeMatch: true };
    const won = (config: object, ...rounds: number[]) =>
      bestOf(
        ...rounds.map((round) =>
          fought(`m-${round}`, [5, 4], inBracket(round, { ...config }, 'double_elim')),
        ),
      )?.stage?.token;

    it('second chance for gold: the grand final before the winners’ final', () => {
      expect(won(gold, 8, 3)).toBe('GF');
    });
    it('second chance for gold: the bout for third place before a winners’ semi-final', () => {
      expect(won(gold, 7, 2)).toBe('LB4');
    });
    it('second chance for bronze: the winners’ final before the bout for third place', () => {
      expect(won(bronze, 3, 6)).toBe('WBF');
    });
  });

  it('a semi-final of 8, not the quarter-final of 32 won with a larger margin', () => {
    const quarter = fought('m-32', [5, 0], inBracket(3, { bracketSize: 32 }));
    const semi = fought('m-8', [5, 4], inBracket(2));
    expect(bestOf(semi, quarter)?.stage?.token).toBe('SF');
  });

  it('a second chance from the last 8 of 32: the losers’ round, further than the round of 16', () => {
    const config = { bracketSize: 32, wbRounds: 5, lbRounds: 4, repechageEntryRound: 3 };
    // By the clock: the round of 32, the round of 16, the winners' quarter-final, the second chance.
    const rows = [1, 2, 3, 6].map((round) =>
      fought(`m-${round}`, round === 3 ? [2, 5] : [5, 4], {
        ...inBracket(round, config, 'double_elim'),
        started_at: `2026-12-26T1${round}:00:00Z`,
      }),
    );
    expect(bestOf(...rows)?.stage?.token).toBe('LB1');
    const bouts = herBoutsOf(ENTRIES, rows);
    const reached = placeCandidateOf(LONGSWORD, bouts, { byEntrantId: new Map() })?.place.reached;
    expect(reached?.token).toBe('LB1');
  });

  it('never a win because the other gave up or was put out, before the Start or after', () => {
    const small = fought('m-small', [5, 4]);
    const forfeit = fought('m-1', [7, 0], { end_reason: 'forfeit' });
    const blackCard = fought('m-2', [6, 0], { end_reason: 'black_card' });
    const beforeTheStart = { ...forfeit, id: 'm-3', started_at: null };
    expect(bestOf(small, forfeit, blackCard, beforeTheStart)).toMatchObject({ hers: 5, other: 4 });
  });

  it('a result put by hand counts, but not on a lower or a level score', () => {
    const byHand = (hers: number, other: number) =>
      fought('m-1', [hers, other], {
        winner_registration_id: LONGSWORD.id,
        end_reason: 'override',
      });
    expect(bestOf(byHand(5, 3))).toMatchObject({ hers: 5, other: 3 });
    expect(bestOf(byHand(3, 5), byHand(4, 4))).toBeUndefined();
  });

  describe('a bout of several rounds shows the rounds won, never the points of its last round', () => {
    const [twoOne, twoNil] = [
      fought('m-21', [3, 5], inRounds(2, 1)),
      fought('m-20', [5, 4], inRounds(2, 0)),
    ];

    it('won 2–1, the last round read 3–5; from the blue side too', () => {
      expect(bestOf(twoOne)).toMatchObject({ hers: 2, other: 1 });
      expect(bestOf(asBlue(twoOne))).toMatchObject({ hers: 2, other: 1 });
    });

    it('won 2–0, the only one of its bracket round', () => {
      const card = bestOf(fought('m-pool', [7, 0]), { ...twoNil, ...inBracket(2) });
      expect(card).toMatchObject({ hers: 2, other: 0, stage: { token: 'SF' } });
    });

    it('the margin is the one of the rounds: 5–2 in points is larger than 2–0 in rounds', () => {
      expect(bestOf(twoNil, fought('m-52', [5, 2]), twoOne)).toMatchObject({ hers: 5, other: 2 });
      expect(bestOf(twoOne, twoNil)).toMatchObject({ hers: 2, other: 0 });
    });

    it('a result put by hand on level rounds is no card, whatever the last round reads', () => {
      const byHand = fought('m-1', [5, 0], { ...inRounds(1, 1), end_reason: 'override' });
      expect(bestOf(byHand)).toBeUndefined();
    });

    it('a bout of one round keeps its score, whatever its round columns hold', () => {
      const one = fought('m-1', [5, 3], { red_round_wins: 1, blue_round_wins: 0 });
      expect(bestOf(one)).toMatchObject({ hers: 5, other: 3 });
    });
  });

  it('a defeat is no card', () => expect(bestOf(fought('m-1', [3, 5]))).toBeUndefined());

  it('her number is the first one when she fought in blue', () => {
    expect(bestOf(asBlue(fought('m-1', [5, 3])))).toMatchObject({ hers: 5, other: 3 });
  });
});

describe('the people she met', () => {
  const nobody = new Set<string>();

  it('the same opponent in two Tournaments counts once, by profile', () => {
    const twice = [met('r-1', 'gp-tom'), met('r-2', 'gp-tom'), met('r-3', 'gp-zoe')];
    expect(peopleMetOf(twice, nobody)).toEqual({
      kind: 'peopleMet',
      opponents: 2,
      firstTime: 2,
      clubs: [{ name: 'Lyon AMHE', met: 2 }],
    });
  });

  it('those she met before are not for the first time', () => {
    const two = [met('r-1', 'gp-tom'), met('r-3', 'gp-zoe')];
    expect(peopleMetOf(two, new Set(['gp-tom']))?.firstTime).toBe(1);
    expect(peopleMetOf(two, new Set(['gp-tom', 'gp-zoe']))?.firstTime).toBeNull();
  });

  it('one opponent with no profile, or herself with none: it is not said (ruling 1917)', () => {
    const one = [met('r-1', 'gp-tom'), met('r-3', null)];
    expect(peopleMetOf(one, nobody)).toMatchObject({ opponents: 2, firstTime: null });
    expect(peopleMetOf([met('r-1', 'gp-tom')], null)?.firstTime).toBeNull();
  });

  it('three clubs at most, the most met first, then by name; a person with no club has none', () => {
    const people = [
      met('r-1', 'gp-1', 'Dijon AMHE'),
      met('r-2', 'gp-2', 'Rennes AMHE'),
      met('r-3', 'gp-3', 'Rennes AMHE'),
      met('r-4', 'gp-4', 'Brest AMHE'),
      met('r-5', 'gp-5', 'Annecy AMHE'),
      met('r-6', 'gp-6', null),
    ];
    expect(peopleMetOf(people, nobody)?.clubs).toEqual([
      { name: 'Rennes AMHE', met: 2 },
      { name: 'Annecy AMHE', met: 1 },
      { name: 'Brest AMHE', met: 1 },
    ]);
  });

  it('nobody met, no card', () => expect(peopleMetOf([], nobody)).toBeUndefined());
});
