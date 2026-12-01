import { vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import {
  mockSupabase,
  supabaseChain,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';

/**
 * The harness of a first press whose write after the record meets a blip
 * (`match-forfeits.after-record.test.ts`, `match-forfeits.reserve.test.ts`): Paul forfeits his bout
 * against Marc; Zoé is the reserve. The caller mocks `common/observability/sentry`.
 */

export const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };
export const DOOR = { door: 'matches/forfeit' };
const FORFEITS = { forfeitingRegistrationId: 'reg-paul', reason: 'voluntary' } as const;

const bout = (type: string, status: string) => ({
  id: 'match-1',
  phase_id: 'phase-1',
  bracket_slot_id: type === 'pool' ? null : 'slot-1',
  red_registration_id: 'reg-paul',
  blue_registration_id: 'reg-marc',
  red_score: 0,
  blue_score: 0,
  status,
  phases: { id: 'phase-1', type, tournament_id: 'tournament-1', config_json: {} },
});

const TABLES: Record<string, TableSeed> = {
  match_forfeits: { rows: [], returning: { id: 'forfeit-1' } },
  bracket_slots: {
    rows: [
      {
        id: 'slot-1',
        phase_id: 'phase-1',
        round: 1,
        source_a_type: 'seed',
        source_b_type: 'seed',
        registration_a_id: 'reg-paul',
        registration_b_id: 'reg-marc',
      },
    ],
  },
  registrations: {
    rows: [{ id: 'reg-zoe', tournament_id: 'tournament-1', status: 'checked_in', seed: 3 }],
  },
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

export function door(type: string, status = 'running', sides: object = {}) {
  const db = mockSupabase({ ...TABLES, matches: { rows: [{ ...bout(type, status), ...sides }] } });
  const completion = { onMatchCompleted: vi.fn(async () => {}) };
  const settles = fighterStatusDouble();
  const service = new MatchForfeitsService(
    db as never,
    completion as never,
    undefined,
    { findDownstreamMatchIds: async () => ['sf-1'], clearDownstreamOf: async () => {} } as never,
    undefined,
    undefined,
    settles,
  );
  return {
    db,
    completion,
    status: settles,
    forfeit: () => service.createForfeit('match-1', FORFEITS),
  };
}

export type Db = ReturnType<typeof mockSupabase>;
export type Row = Record<string, unknown>;

/** The writes of `table` whose row `fails` picks meet a blip, each time. */
export function blipOnWrite(db: Db, table: string, fails: (row: Row) => boolean) {
  const seeded = db.from.getMockImplementation()!;
  db.from.mockImplementation((name: string) => {
    const chain = seeded(name);
    if (name !== table) return chain;
    const update = chain.update;
    chain.update = vi.fn((row: Row) =>
      fails(row) ? supabaseChain({ data: null, error: FETCH_FAILED }) : update(row as never),
    ) as never;
    return chain;
  });
}

export const reports = () => vi.mocked(captureApiException).mock.calls;
export const blip = (what: string) => [new OwnWordsError(`${what}: no code`), DOOR];
export const noRow = (what: string) => [new OwnWordsError(`${what}: no row matched`), DOOR];
export const updates = (db: Db, table: string) =>
  writesTo(db, table)
    .filter((write) => write.op === 'update')
    .map((write) => write.row as Row);
