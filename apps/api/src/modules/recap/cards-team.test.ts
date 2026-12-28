/**
 * The cards of somebody who fought in a team (rulings 1901, 1902, 1915, 1925, 1929), asked of the whole recap: the
 * place, the best win and the teammates.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { foughtByTeam, inATeam, ROSTER, TEAM_OPEN, teamRow } from './deeds.fixtures';
import {
  cardOf,
  type fighterTables,
  fought,
  foughtNothing,
  hit,
  inBracket,
  kindsOf,
  LAST_WRITE,
  played,
  readyOf,
  recapWorld,
  rules,
} from './fighter.fixtures';

type Tables = ReturnType<typeof fighterTables>;

beforeEach(() => quietFailedCalls());

/** Léa with a team, and no entry of her own. */
const inTeamAlone = (change: (tables: Tables) => void) =>
  recapWorld((tables) => {
    foughtNothing(tables);
    change(tables);
  });

describe('the place of a team', () => {
  it('is on the card, the last one too: 12th of 12 (ruling 1904)', async () => {
    const lost = foughtByTeam('m-team', [2, 5]);
    const answer = await inTeamAlone((tables) => inATeam(tables, [lost])).recapOf();
    expect(cardOf(answer, 'places')).toEqual({
      kind: 'places',
      best: {
        tournament: 'Team Open',
        weapon: 'Sabre',
        team: 'Les Deux Rives',
        place: 12,
        of: 12,
        reached: { token: null, pool: 'Pool 3', bronze: false },
      },
      others: [],
    });
  });

  it('is beside her own, by the same rule: 12th of 42 is the large one', async () => {
    const places = cardOf(await recapWorld((tables) => inATeam(tables)).recapOf(), 'places');
    expect(places?.best).toMatchObject({ tournament: 'Longsword Open', team: null });
    expect(places?.others).toMatchObject([{ tournament: 'Team Open', team: 'Les Deux Rives' }]);
  });

  it('is not said of a disqualified team, nor asked; the other cards stay (ruling 1929)', async () => {
    const { placements, recapOf } = inTeamAlone((tables) =>
      inATeam(tables, undefined, teamRow({ out_status: 'disqualified' })),
    );
    expect(kindsOf(await recapOf())).toEqual(['bestWin', 'teammates']);
    expect(placements.of).not.toHaveBeenCalled();
  });

  it('is said of a withdrawn team that the ranking holds', async () => {
    const { recapOf } = inTeamAlone((tables) =>
      inATeam(tables, undefined, teamRow({ out_status: 'withdrawn' })),
    );
    expect(cardOf(await recapOf(), 'places')?.best.place).toBe(12);
  });

  it('is not said of a team that fought without her', async () => {
    const { placements, recapOf } = recapWorld((tables) => {
      inATeam(tables);
      satOut(tables, 'm-team');
    });
    const answer = await recapOf();
    expect(cardOf(answer, 'places')?.others).toEqual([]);
    expect(kindsOf(answer)).not.toContain('teammates');
    expect(placements.of.mock.calls).toEqual([['t-longsword', true, LAST_WRITE]]);
  });

  it('a hidden team Tournament is in no card', async () => {
    const draft = { ...TEAM_OPEN, status: 'draft' };
    const { recapOf } = recapWorld((tables) =>
      inATeam(tables, undefined, teamRow({ tournaments: draft })),
    );
    const answer = await recapOf();
    expect(readyOf(answer).did).toMatchObject({ bouts: 2, weapons: ['Longsword'] });
    expect(JSON.stringify(answer)).not.toContain('Les Deux Rives');
    expect(kindsOf(answer)).not.toContain('teammates');
  });
});

/** The line-up of the bout names Tom alone for her team. */
function satOut(tables: Tables, matchId: string): void {
  (tables.match_lineups.rows as object[]).push({
    id: `lineup-${matchId}`,
    match_id: matchId,
    team_id: 'team-rives',
    team_slot_id: 'slot-Tom',
    voided: false,
  });
}

describe('the best win of a team', () => {
  const bestOf = async (change: (tables: Tables) => void) =>
    cardOf(await inTeamAlone(change).recapOf(), 'bestWin');

  it('says her team, the stage, and the line of a bout of one round', async () => {
    const card = await bestOf((tables) => {
      inATeam(tables, [foughtByTeam('m-team', [3, 1])]);
      const hits = [
        hit(1, { match_id: 'm-team', first_strike_value: 3 }),
        hit(2, { match_id: 'm-team', first_striker_color: 'blue' }),
      ];
      tables.exchanges.rows = hits.map((row) => ({ ...row, voided: false }));
      const given = { match_id: 'm-team', occurred_at: '2026-12-26T09:05:00Z', voided: false };
      const card = { ...given, registration_id: null, sequence: 3, score_delta: -1 };
      tables.match_penalties.rows = [
        { ...card, id: 'c-1', team_id: '0pp0-team' },
        { ...card, id: 'c-2', team_id: 'team-rives' },
      ];
    });
    expect(card).toMatchObject({
      weapon: 'Sabre',
      team: 'Les Deux Rives',
      hers: 3,
      other: 1,
      stage: { token: null, pool: 'Pool 3', bronze: false },
      at: '2026-12-26T11:00:00Z',
    });
    expect(card?.line?.exchanges).toMatchObject([
      { scoringSide: 'red', scoreDelta: 3 },
      { scoringSide: 'blue', scoreDelta: 1 },
    ]);
    expect(card?.line?.penalties.map(({ side }) => side)).toEqual(['blue', 'red']);
  });

  it('from the blue side, her team’s number is the first', async () => {
    const blue = foughtByTeam('m-team', [2, 5], {
      red_team_id: '0pp0-team',
      blue_team_id: 'team-rives',
      winner_team_id: 'team-rives',
    });
    expect(await bestOf((tables) => inATeam(tables, [blue]))).toMatchObject({ hers: 5, other: 2 });
  });

  it('of a series of duels: the duels won, with no line, and its Exchanges are not read', async () => {
    const phase = { count: 3, fightAll: false };
    const duels = foughtByTeam('m-team', [1, 5], {
      winner_team_id: 'team-rives',
      red_round_wins: 2,
      blue_round_wins: 1,
      match_rules: rules({ teamDuels: { pool: phase, bracket: phase, finals: phase } }),
    });
    const { rulesets, recapOf } = inTeamAlone((tables) => inATeam(tables, [duels]));
    expect(cardOf(await recapOf(), 'bestWin')).toMatchObject({ hers: 2, other: 1, line: null });
    expect(rulesets.resolve).not.toHaveBeenCalled();
  });

  it('is never a bout she sat out, however large', async () => {
    const card = await bestOf((tables) => {
      inATeam(tables, [
        foughtByTeam('m-hers', [5, 4]),
        foughtByTeam('m-theirs', [9, 0], inBracket(3)),
      ]);
      satOut(tables, 'm-theirs');
    });
    expect(card).toMatchObject({ hers: 5, other: 4 });
  });

  it('is never one that the other team gave up', async () => {
    const given = foughtByTeam('m-team', [5, 0], { end_reason: 'forfeit' });
    expect(await bestOf((tables) => inATeam(tables, [given]))).toBeUndefined();
  });

  it('is one card with her own, by the same rule', async () => {
    const answerOf = (team: Parameters<typeof foughtByTeam>[2]) =>
      recapWorld((tables) => inATeam(tables, [foughtByTeam('m-team', [5, 4], team)])).recapOf();
    // Her own Pool win is 3–1, so the margin decides between two Pool wins, and a bracket comes first.
    expect(cardOf(await answerOf({}), 'bestWin')).toMatchObject({ team: null, hers: 3 });
    expect(cardOf(await answerOf(inBracket(2)), 'bestWin')).toMatchObject({
      team: 'Les Deux Rives',
      stage: { token: 'SF' },
    });
  });
});

describe('the teammates', () => {
  const namesIn = async (team_slots: typeof ROSTER) => {
    const { recapOf } = inTeamAlone((tables) =>
      inATeam(tables, undefined, teamRow({ team_slots })),
    );
    return cardOf(await recapOf(), 'teammates')?.names;
  };

  it('are the Slots that hold somebody now, in their order, then the Reserves (ruling 1106)', async () => {
    const answer = await inTeamAlone((tables) => inATeam(tables)).recapOf();
    // Slot 3 holds nobody, and Hugo left it.
    expect(cardOf(answer, 'teammates')).toEqual({
      kind: 'teammates',
      team: 'Les Deux Rives',
      names: ['Léa Fontaine', 'Tom Mercier', 'Zoé Lambert', 'Iris Morel'],
    });
  });

  it('she is on her own list, last, once she has left; as a Reserve she is there once', async () => {
    const others = ROSTER.filter(({ person_id }) => person_id !== 'p-lea');
    expect(await namesIn(others)).toEqual([
      'Tom Mercier',
      'Zoé Lambert',
      'Iris Morel',
      'Léa Fontaine',
    ]);
    const lea = ROSTER.find(({ person_id }) => person_id === 'p-lea')!;
    const asReserve = [{ ...lea, position: null }, ...others];
    expect(await namesIn(asReserve)).toEqual([
      'Tom Mercier',
      'Zoé Lambert',
      'Iris Morel',
      'Léa Fontaine',
    ]);
    expect(await namesIn([])).toEqual(['Léa Fontaine']);
  });

  it('with two teams: the one she is in now, then the one she fought for last', async () => {
    const other = teamRow({ id: 'team-late', name: 'Les Tardifs', team_slots: ROSTER.slice(1, 2) });
    // The first team fought at 11:00.
    const teamOf = async (left: boolean, hour = '17') => {
      const late = foughtByTeam('m-late', [1, 5], {
        red_team_id: 'team-late',
        started_at: `2026-12-26T${hour}:00:00Z`,
      });
      const { recapOf } = inTeamAlone((tables) => {
        inATeam(tables);
        inATeam(tables, [late], other);
        if (left) tables.team_slots.rows[1]!.retired_at = '2026-12-26T18:00:00Z';
      });
      return cardOf(await recapOf(), 'teammates')?.team;
    };
    expect(await teamOf(false)).toBe('Les Tardifs');
    expect(await teamOf(false, '10')).toBe('Les Deux Rives');
    expect(await teamOf(true)).toBe('Les Deux Rives');
  });

  it('there is no best number and nobody met: the points are the team’s', async () => {
    const answer = await inTeamAlone((tables) => {
      inATeam(tables);
      tables.exchanges.rows = [{ ...hit(1, { match_id: 'm-team' }), voided: false }];
    }).recapOf();
    expect(kindsOf(answer)).toEqual(['places', 'bestWin', 'teammates']);
    expect(readyOf(answer).did).toMatchObject({ bouts: 1, weapons: ['Sabre'] });
  });
});

describe('the bouts of the cover', () => {
  it('are her own and her team’s, and each weapon is said once', async () => {
    const { recapOf } = recapWorld((tables) => {
      const longsword = { ...TEAM_OPEN, weapon: 'Longsword' };
      inATeam(tables, undefined, teamRow({ tournaments: longsword }));
      tables.matches.rows.push(played(fought('m-extra', [1, 5])));
    });
    expect(readyOf(await recapOf()).did).toMatchObject({ bouts: 4, weapons: ['Longsword'] });
  });
});

describe('the other team', () => {
  it('is found nowhere in the answer, by name or by id (ruling 1902)', async () => {
    const { recapOf } = recapWorld(
      (tables) => inATeam(tables, [foughtByTeam('m-team', [5, 0], inBracket(2))]),
      { whole: true },
    );
    const answer = await recapOf();
    expect(cardOf(answer, 'bestWin')?.team).toBe('Les Deux Rives');
    expect(JSON.stringify(answer)).not.toMatch(/opponents of|marc|petit|0pp0/i);
  });
});
