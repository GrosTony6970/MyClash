import { beforeEach, describe, expect, it } from 'vitest';
import { ANONYMOUS_USER_ID } from '../../common/auth/request-user';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { OrganizationsService } from '../organizations/organizations.service';
import { LiveStateService } from './live-state.service';

/**
 * The hall's live board (`/live`, the event home's live cards, the display's "Now live") sends
 * each bout's board fields (slice 6 plan, B10b; call 44): a running duel bout shows its open duel's
 * points with the pill "Duel N of M · a–b", so the row carries the duels won, the flag of its
 * copy, the current duel and the phase's count. Lyon Blades lead Nantes Edge 2 duels to 1 on
 * Piste 1, 3–2 in duel 4 of 4; an individual best-of-3 is next.
 */

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const LICE_ID = '22222222-2222-4222-8222-222222222222';
const LYON = { id: 'team-lyon', name: 'Lyon Blades', color: 'teal', logo_url: null };
const NANTES = { id: 'team-nantes', name: 'Nantes Edge', color: null, logo_url: null };
const DUELS = {
  matchFormat: {
    teamDuels: {
      pool: { count: 4, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    },
  },
};
const BEST_OF_3 = { matchFormat: { bestOf: { pool: 3, bracket: 3, finals: 3 } } };

const bout = (id: string, status: string, over: Record<string, unknown>) => ({
  id,
  status,
  scheduled_at: null,
  match_number_label: 'L1-P1-M01',
  lice_id: LICE_ID,
  red_score: 3,
  blue_score: 2,
  red_round_wins: 2,
  blue_round_wins: 1,
  current_round: 4,
  red: null,
  blue: null,
  red_team: LYON,
  blue_team: NANTES,
  phases: {
    type: 'pool',
    config_json: null,
    tournaments: { id: 't-1', name: 'Team Open', status: 'running' },
  },
  'phases.tournaments.status': 'running',
  ...over,
});

let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf('ListBoard');
});

function board() {
  const db = mockSupabase({
    events: {
      rows: [
        {
          id: EVENT_ID,
          start_date: new Date().toISOString(),
          timezone: 'Europe/Paris',
          status: 'published',
          organization_id: 'org-1',
        },
      ],
    },
    lices: { rows: [{ id: LICE_ID, event_id: EVENT_ID, name: 'Piste 1', sort_order: 0 }] },
    event_programme_blocks: { rows: [] },
    matches: {
      rows: [
        bout('duel-now', 'running', { match_rules: { ruleset_config: DUELS } }),
        bout('best-of-next', 'scheduled', { match_rules: { ruleset_config: BEST_OF_3 } }),
      ],
    },
  });
  const live = new LiveStateService(db as never, new OrganizationsService(db as never));
  return {
    read: () => live.getLiveState(EVENT_ID, { userId: ANONYMOUS_USER_ID, staff: null }),
    db,
  };
}

describe('LiveStateService: the board fields of a bout on the hall board', () => {
  it('a running duel bout: its points, its duels won, the flag, the duel and the count', async () => {
    const [piste] = (await board().read()).lices;

    expect(piste?.runningMatch).toMatchObject({
      id: 'duel-now',
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
      currentRound: 4,
      duelCount: 4,
    });
  });

  it('an individual best-of-3 is no duel bout, though it has round wins (the anti-goal)', async () => {
    const [piste] = (await board().read()).lices;

    expect(piste?.nextMatch).toMatchObject({
      id: 'best-of-next',
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      duels: false,
      duelCount: null,
    });
    expect(warnings()).toEqual([]);
  });

  it('reads the round wins, the current duel, the copy and the phase type', async () => {
    const { read, db } = board();
    await read();

    expect(selectsFor(db.from, 'matches')[0]).toBe(
      'id,status,scheduled_at,started_at,updated_at,match_number_label,lice_id,red_score,blue_score,' +
        'red_round_wins, blue_round_wins, current_round,match_rules(ruleset_config),' +
        'red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),' +
        'blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),' +
        'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
        'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url),' +
        'phases!inner(type,config_json,tournaments!inner(id,name,status,weapon)),' +
        'pools(sort_order),bracket_slots(round),swiss_rounds(round_number)',
    );
  });
});
