import { vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';

/**
 * The harness of the repair of a Fighter's forfeit (`match-forfeits.fighter-repair.test.ts`, and
 * `match-forfeits.second-press.test.ts` for the forfeit panel's second press): Paul forfeited his
 * bout against Marc.
 */

export const RECORD = {
  id: 'forfeit-1',
  match_id: 'match-1',
  tournament_id: 'tournament-1',
  reason: 'black_card_1',
  forfeiting_registration_id: 'reg-paul',
  forfeiting_team_id: null,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  forfeiting_score: 0,
  opponent_score: 7,
  resulting_match_state: {},
  voided_at: null,
};

/** The rules a first press is recorded by. */
const RULES = {
  tournaments: {
    rows: [{ id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' }],
  },
  penalty_rulesets: {
    rows: [
      {
        id: 'pr-1',
        first_black_card_forfeit: 'match',
        second_black_card_forfeit: 'tournament',
        forfeit_rules: CLUB_START_FORFEIT_RULES,
      },
    ],
  },
};

const BOUT = {
  id: 'match-1',
  phase_id: 'phase-1',
  red_registration_id: 'reg-paul',
  red_team_id: null,
  blue_team_id: null,
  blue_registration_id: 'reg-marc',
  red_score: 1,
  blue_score: 1,
  status: 'paused',
};

const serviceOver = (
  db: object,
  completion: object,
  frozen: object,
  status: ReturnType<typeof fighterStatusDouble>,
) =>
  new MatchForfeitsService(
    db as never,
    completion as never,
    undefined,
    undefined,
    frozen as never,
    undefined,
    status,
  );

export function door(
  type: string,
  over: Record<string, unknown> = {},
  forfeits: Record<string, unknown>[] = [RECORD],
) {
  const bout = {
    ...BOUT,
    phases: { id: 'phase-1', type, tournament_id: 'tournament-1', config_json: {} },
    ...over,
  };
  const db = mockSupabase({
    matches: { rows: [bout] },
    match_forfeits: { rows: forfeits, returning: { id: 'forfeit-1' } },
    ...RULES,
  });
  const completion = {
    onMatchCompleted: vi.fn(async (_matchId: string) => false),
    tellDecision: vi.fn(),
  };
  const status = fighterStatusDouble(undefined, () => db.writes);
  const frozen = { assertResultMutationAllowed: vi.fn(async () => undefined) };
  const service = serviceOver(db, completion, frozen, status);
  const actor = { staffAccountId: 'staff-1' };
  return {
    db,
    completion,
    status,
    frozen,
    /** A press of the forfeit panel. */
    press: (over: object = {}) =>
      service.createForfeit(
        'match-1',
        { forfeitingRegistrationId: 'reg-paul', reason: 'voluntary', ...over } as never,
        actor,
      ),
    /** The forfeit of a black card: its door hands the rules it read. */
    card: () =>
      service.createForfeit(
        'match-1',
        { forfeitingRegistrationId: 'reg-paul', reason: 'black_card_1' } as never,
        actor,
        undefined,
        { rules: CLUB_START_FORFEIT_RULES, cardEffect: 'match' },
      ),
    repair: (over: object = {}) => service.repairCardForfeit({ ...RECORD, ...over }, actor),
  };
}

export const completed = {
  status: 'completed',
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  red_score: 0,
  blue_score: 7,
  end_reason: 'black_card',
};

/** A record whose result is stamped. */
export const STAMPED = { resulting_match_state: completed };
/** A settle that moved the Fighter. */
export const MOVED = {
  before: 'checked_in',
  after: 'withdrawn',
  forfeited: 0,
  broughtBack: 0,
  moved: true,
};
