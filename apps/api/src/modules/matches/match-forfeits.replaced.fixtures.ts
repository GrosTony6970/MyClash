import { vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { mockSupabase, scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';

/**
 * The bout of a reserve (ruling 1215), for `match-forfeits.replaced.test.ts` and
 * `match-forfeits.replaced-taken-back.test.ts`. Paul did not show for his first bracket bout against
 * Marc, and Chloé, a reserve, took his place: his forfeit is closed (`replaced_at`, 0295).
 */

const CLOSED_AT = '2026-11-30T10:00:00Z';
export const PAULS = {
  id: 'forfeit-paul',
  match_id: 'match-1',
  tournament_id: 'tournament-1',
  reason: 'voluntary',
  fighter_outcome: 'disqualified',
  forfeiting_registration_id: 'reg-paul',
  forfeiting_team_id: null,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  forfeiting_score: 0,
  opponent_score: 7,
  replacement_registration_id: 'reg-chloe',
  replaced_at: CLOSED_AT as string | null,
  previous_match_state: { status: 'scheduled' },
  resulting_match_state: { status: 'scheduled' },
  voided_at: null as string | null,
  created_at: '2026-11-30T09:59:00Z',
  updated_at: CLOSED_AT,
};
/** Its close failed: the record still reads live, and Paul is no side of the bout. */
export const UNCLOSED = { ...PAULS, replacement_registration_id: null, replaced_at: null };
export const ENDED = {
  status: 'completed',
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  red_score: 0,
  blue_score: 7,
  end_reason: 'forfeit',
};
/** Chloé's own forfeit, which ended the bout. */
export const CHLOES = {
  ...PAULS,
  id: 'forfeit-chloe',
  fighter_outcome: null,
  forfeiting_registration_id: 'reg-chloe',
  replacement_registration_id: null,
  replaced_at: null,
  previous_match_state: { status: 'paused', red_score: 1, blue_score: 1 },
  resulting_match_state: { ...ENDED },
  created_at: '2026-11-30T11:00:00Z',
};
const BOUT = {
  id: 'match-1',
  phase_id: 'phase-1',
  bracket_slot_id: 'slot-1',
  red_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_registration_id: 'reg-marc',
  blue_team_id: null,
  red_score: 1,
  blue_score: 1,
  status: 'paused',
  phases: { id: 'phase-1', type: 'single_elim', tournament_id: 'tournament-1', config_json: {} },
};
const entrant = (id: string, seed: number) => ({
  id,
  tournament_id: 'tournament-1',
  status: 'checked_in',
  seed,
});

function tables(bout: object, forfeits: Record<string, unknown>[]) {
  return {
    matches: { rows: [{ ...BOUT, ...bout }] },
    match_forfeits: { rows: forfeits, returning: { id: 'forfeit-new' } },
    bracket_slots: {
      rows: [
        {
          id: 'slot-1',
          phase_id: 'phase-1',
          round: 1,
          source_a_type: 'seed',
          source_b_type: 'seed',
          registration_a_id: 'reg-chloe',
          registration_b_id: 'reg-marc',
        },
      ],
    },
    // Paul, in no slot any more, is the best seed of those left.
    registrations: { rows: [entrant('reg-paul', 1), entrant('reg-luc', 9)] },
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
}

export function door(forfeits: Record<string, unknown>[] = [PAULS], bout: object = {}) {
  const db = mockSupabase(tables(bout, forfeits));
  const bracket = {
    findDownstreamMatchIds: vi.fn(async () => [] as string[]),
    clearDownstreamOf: vi.fn(async () => {}),
  };
  const status = fighterStatusDouble(undefined, () => db.writes);
  const service = new MatchForfeitsService(
    db as never,
    { onMatchCompleted: vi.fn(async () => false) } as never,
    undefined,
    bracket as never,
    undefined,
    undefined,
    status,
  );
  const press = (id: string, reason = 'voluntary', byCard = false) =>
    service.createForfeit(
      'match-1',
      { forfeitingRegistrationId: id, reason } as never,
      {},
      undefined,
      byCard ? { rules: CLUB_START_FORFEIT_RULES, cardEffect: 'match' } : undefined,
    );
  return { db, bracket, status, service, press };
}

type Door = ReturnType<typeof door>;
export const writes = ({ db }: Door, table: string, op: string) =>
  writesTo(db, table).filter((write) => write.op === op);
export const rows = (opened: Door, table: string, op: string) =>
  writes(opened, table, op).map((write) => write.row);
/** The records an update touched. */
export const touched = (opened: Door) =>
  writes(opened, 'match_forfeits', 'update').map((write) => scopedTo(write, 'id'));
export const settled = ({ status }: Door) => status.calls.map(({ input }) => input.registrationId);
export const MUST_BELONG = 'Forfeiting registration must belong to the current match';
