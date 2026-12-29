import { describe, expect, it } from 'vitest';
import {
  LICE_MATCH_SELECT,
  LICE_MATCH_STATUSES,
  compareLiceMatchOrder,
  mapLiceMatchRow,
} from './lice-matches';

const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'm1',
  status: 'scheduled',
  pool_id: null,
  scheduled_at: '2026-08-04T13:37:00Z',
  match_number_label: 'M1',
  red_score: 0,
  blue_score: 0,
  match_rules: { ruleset_config: {} },
  phases: {
    config_json: null,
    tournaments: { name: 'Sidesword Open', weapon: 'sidesword', scoring_config_json: null },
  },
  pools: null,
  bracket_slots: null,
  swiss_rounds: null,
  red: { persons: { given_name: 'Adrián', family_name: 'Dardo Lanzafina' } },
  blue: { persons: { given_name: 'Valentin', family_name: 'Armefine' } },
  ...over,
});

describe('LICE_MATCH_SELECT', () => {
  it('carries what the list renders and what referee precedence needs', () => {
    // pool_id is the one column the older mappers never asked for; without it
    // a pool-scope referee can never be resolved for a match.
    for (const column of ['pool_id', 'red_score', 'blue_score', 'scoring_config_json']) {
      expect(LICE_MATCH_SELECT).toContain(column);
    }
  });

  // The double answers the whole row whatever is selected: only the string proves a team side
  // is read.
  it('reads each side as a Registration or a team', () => {
    expect(LICE_MATCH_SELECT).toEqual(
      'id,status,scheduled_at,started_at,updated_at,match_number_label,pool_id,red_score,blue_score,' +
        'red_registration_id,blue_registration_id,side_order,locked_at,' +
        'red_round_wins, blue_round_wins, current_round,match_rules(ruleset_config),' +
        'phases!inner(type,config_json,tournaments!inner(id,name,weapon,status,scoring_config_json)),' +
        'pools(sort_order),bracket_slots(round),swiss_rounds(round_number),' +
        'red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),' +
        'blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),' +
        'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
        'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url)',
    );
  });
});

describe('LICE_MATCH_STATUSES', () => {
  it('includes completed and excludes voided', () => {
    // Completed is the whole point — the old endpoint filtered it out, so a
    // played bout was unreachable from the piste screen.
    expect(LICE_MATCH_STATUSES).toContain('completed');
    expect(LICE_MATCH_STATUSES).not.toContain('voided');
  });
});

describe('compareLiceMatchOrder', () => {
  it('orders by scheduled_at first', () => {
    const early = row({ scheduled_at: '2026-08-04T13:00:00Z' });
    const late = row({ scheduled_at: '2026-08-04T14:00:00Z' });
    expect(compareLiceMatchOrder(early, late)).toBeLessThan(0);
    expect(compareLiceMatchOrder(late, early)).toBeGreaterThan(0);
  });

  it('sinks unscheduled matches to the end', () => {
    const scheduled = row({ scheduled_at: '2026-08-04T13:00:00Z' });
    const unscheduled = row({ scheduled_at: null });
    expect(compareLiceMatchOrder(scheduled, unscheduled)).toBeLessThan(0);
    expect(compareLiceMatchOrder(unscheduled, scheduled)).toBeGreaterThan(0);
  });

  it('breaks ties numerically, so M2 comes before M10', () => {
    // A string sort — which is what PostgREST would apply — puts M10 first.
    const m2 = row({ match_number_label: 'L1-P1-M2' });
    const m10 = row({ match_number_label: 'L1-P1-M10' });
    expect(compareLiceMatchOrder(m2, m10)).toBeLessThan(0);
    expect([m10, m2].sort(compareLiceMatchOrder).map((r) => r['match_number_label'])).toEqual([
      'L1-P1-M2',
      'L1-P1-M10',
    ]);
  });

  // Three reads walk a piste (the list, the pad's tiles, the bouts the tablet
  // keeps), and each gets its rows from SQL in its own order. A tie left to
  // that order gave the list A, B and the kept piste B, A.
  it('orders bracket bouts of one time by their slot, whatever order they arrive in', () => {
    const slot = (label: string) => row({ id: `slot-${label}`, match_number_label: label });
    const labels = (rows: Array<Record<string, unknown>>) =>
      rows.sort(compareLiceMatchOrder).map((r) => r['match_number_label']);

    expect(labels([slot('10'), slot('2'), slot('1')])).toEqual(['1', '2', '10']);
    expect(labels([slot('2'), slot('1'), slot('10')])).toEqual(['1', '2', '10']);
  });

  // Two Pools fight on one piste at one time: bout 3 of each comes before bout
  // 10 of either. The label alone would put all of Pool 1 first.
  it('puts the bout number before the Pool, across two Pools of one time', () => {
    const p1m10 = row({ id: 'a', match_number_label: 'L1-P1-M10' });
    const p2m3 = row({ id: 'b', match_number_label: 'L1-P2-M3' });

    expect([p1m10, p2m3].sort(compareLiceMatchOrder)).toEqual([p2m3, p1m10]);
  });

  it('orders two bouts of one time and one number by their id, both ways round', () => {
    const a = row({ id: 'bout-a', match_number_label: 'L1-P1-M3' });
    const b = row({
      id: 'bout-b',
      match_number_label: 'L1-P2-M3',
      scheduled_at: a['scheduled_at'],
    });
    const same = row({ id: 'bout-c', match_number_label: 'L1-P1-M3' });

    expect([b, a].sort(compareLiceMatchOrder)).toEqual([a, b]);
    expect([same, a].sort(compareLiceMatchOrder)).toEqual([a, same]);
    expect(compareLiceMatchOrder(a, a)).toBe(0);
  });
});

describe('mapLiceMatchRow', () => {
  // Call 6: the piste list names a team side by its team, with its colour chip.
  it('names a team side by its team, with its colour', () => {
    const team = (id: string, name: string, color: string | null) => ({
      id,
      name,
      color,
      logo_url: null,
    });
    const mapped = mapLiceMatchRow(
      row({
        red: null,
        blue: null,
        red_team: team('team-lyon', 'Lyon Blades', 'teal'),
        blue_team: team('team-nantes', 'Nantes Edge', null),
      }),
      [],
    );
    expect(mapped).toMatchObject({
      redFighterName: 'Lyon Blades',
      blueFighterName: 'Nantes Edge',
      redColour: 'teal',
      blueColour: null,
    });
  });

  // A bracket side not filled yet has no name: null, so the screen writes "Red" in its place.
  it('gives a side not known yet no name and no colour', () => {
    const mapped = mapLiceMatchRow(row({ red: null, red_team: null }), []);
    expect(mapped).toMatchObject({
      redFighterName: null,
      redColour: null,
      blueFighterName: 'Valentin Armefine',
    });
  });

  it('projects the fields the piste list renders', () => {
    const referee = {
      name: 'Marc Lefevre',
      role: 'arbitre_declarant',
      roleLabel: 'Déclarant',
      roleColor: 'orange',
      status: 'confirmed',
    };
    const mapped = mapLiceMatchRow(
      row({ status: 'completed', red_score: 7, blue_score: 3, pool_id: 'p1' }),
      [referee],
    );
    expect(mapped).toMatchObject({
      id: 'm1',
      status: 'completed',
      poolId: 'p1',
      weapon: 'sidesword',
      redFighterName: 'Adrián Dardo Lanzafina',
      blueFighterName: 'Valentin Armefine',
      redScore: 7,
      blueScore: 3,
      tournamentName: 'Sidesword Open',
      referees: [referee],
    });
  });

  it('defaults absent scores to 0 rather than leaking null into the UI', () => {
    const mapped = mapLiceMatchRow(row({ red_score: null, blue_score: null }), []);
    expect(mapped.redScore).toBe(0);
    expect(mapped.blueScore).toBe(0);
  });

  it('projects the weapon, without which the bracket cards carry no round code', () => {
    // `BracketView.roundCodeFor` returns undefined the moment weapon is null,
    // so dropping it here silently blanks the code on every card — a screen
    // that looks fine and is missing the one label the operator calls a bout by.
    expect(mapLiceMatchRow(row(), []).weapon).toBe('sidesword');
    const noWeapon = row({ phases: { config_json: null, tournaments: { name: 'T' } } });
    expect(mapLiceMatchRow(noWeapon, []).weapon).toBeNull();
  });

  // Slice 6, B10b (call 44): the piste's bout card shows a running duel bout's pill. Lyon Blades
  // lead 2 duels to 1, 3–2 in duel 2 of the Final; the bracket fights 4 duels, the finals 3.
  describe('the board fields', () => {
    const teamDuels = {
      pool: { count: 4, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    };
    const final = (matchFormat: Record<string, unknown>) =>
      row({
        status: 'running',
        match_number_label: 'Final',
        red_score: 3,
        blue_score: 2,
        red_round_wins: 2,
        blue_round_wins: 1,
        current_round: 2,
        match_rules: { ruleset_config: { matchFormat } },
        phases: { type: 'single_elim', config_json: null, tournaments: { name: 'T' } },
      });

    it('a duel bout: its duels won, the flag, the duel and the finals’ count; its scores kept', () => {
      expect(mapLiceMatchRow(final({ teamDuels }), [])).toMatchObject({
        redScore: 3,
        blueScore: 2,
        redRoundWins: 2,
        blueRoundWins: 1,
        duels: true,
        currentRound: 2,
        duelCount: 3,
      });
    });

    it('an individual best-of-3 is no duel bout, though it has round wins (the anti-goal)', () => {
      const bestOf = { bestOf: { pool: 3, bracket: 3, finals: 3 } };
      expect(mapLiceMatchRow(final(bestOf), [])).toMatchObject({
        redScore: 3,
        redRoundWins: 2,
        duels: false,
        duelCount: null,
      });
    });

    it('sends no copy of the rules', () => {
      expect(mapLiceMatchRow(final({ teamDuels }), [])).not.toHaveProperty('match_rules');
    });
  });

  it('passes the tournament scoring config through for the corner colours', () => {
    const config = { sideColors: { red: '#123456', blue: '#654321' } };
    const mapped = mapLiceMatchRow(
      row({
        phases: {
          config_json: null,
          tournaments: { name: 'T', weapon: 'sidesword', scoring_config_json: config },
        },
      }),
      [],
    );
    expect(mapped.scoringConfig).toEqual(config);
  });
});
