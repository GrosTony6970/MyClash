import { vi } from 'vitest';
import { FFAMHE_FORFEIT_RULES, type ForfeitRules } from '@myclash/types/forfeit-rules';
import type { TeamOutStatus } from '@myclash/types/team-out';
import {
  mockSupabase,
  writesTo,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { FormatProgressService } from '../format-progress/format-progress.service';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import type { SetTeamOutDto } from './dto/teams.dto';
import { TeamStatusService } from './team-status.service';

/**
 * A team Tournament for the team status door's stories (slice 8, D3, D4): Team Longsword's Pool of
 * Lyon Blades, Paris Fers, Nice Lames and Metz Épées. Lyon–Paris is not fought yet; Lyon beat Nice;
 * Lyon gave its bout against Metz up by a hand forfeit (Marc's, `auto_created: false`). Every table
 * but `teams` is seeded; `teams` answers in turn (the door's read, its write, the follow's
 * re-reads), because a seeded table keeps the row a write changed as it was.
 */

export const T = 't-longsword';
export const LYON = 'team-lyon';
export const PARIS = 'team-paris';
export const NICE = 'team-nice';
export const METZ = 'team-metz';
export const USER = 'u-marc';
/** The server's now during the press: Lyon's spell out starts here. */
export const NOW = '2026-12-10T10:00:00.000Z';

/** The bouts' read of a team (`out-bouts.ts`): both kinds of each side and of the winner. */
export const TEAM_UNFOUGHT_SELECT =
  'id, phase_id, swiss_round_id, red_registration_id, red_team_id, blue_registration_id, blue_team_id, red_score, blue_score, status, winner_registration_id, winner_team_id, ended_at, end_reason';

/** A bout of the Pool, red against blue, not fought unless `over` says so. */
export const bout = (id: string, red: string, blue: string, over: SupabaseRow = {}) => ({
  id,
  phase_id: 'p-pool',
  swiss_round_id: null,
  red_registration_id: null,
  red_team_id: red,
  blue_registration_id: null,
  blue_team_id: blue,
  red_score: 0,
  blue_score: 0,
  status: 'scheduled',
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
  ...over,
});

export const LYON_PARIS = bout('m-paris', LYON, PARIS);
export const LYON_NICE = bout('m-nice', LYON, NICE, {
  status: 'completed',
  red_score: 5,
  blue_score: 3,
  winner_team_id: LYON,
  ended_at: '2026-12-10T09:00:00.000Z',
});
export const LYON_METZ = bout('m-metz', LYON, METZ, {
  status: 'completed',
  blue_score: 6,
  winner_team_id: METZ,
  ended_at: '2026-12-10T09:30:00.000Z',
  end_reason: 'forfeit',
});

/** Marc's hand forfeit of Lyon–Metz: a person wrote it, the status did not. */
export const MARCS_FORFEIT = {
  id: 'f-hand',
  match_id: 'm-metz',
  tournament_id: T,
  forfeiting_registration_id: null,
  forfeiting_team_id: LYON,
  winner_registration_id: null,
  winner_team_id: METZ,
  reason: 'voluntary',
  auto_created: false,
  voided_at: null,
  voided_by_return: false,
  replaced_at: null,
};

/** Lyon as `teams` answers it: in, or out since `since`. */
export const lyonRow = (status: TeamOutStatus | null = null, since: string | null = null) => ({
  id: LYON,
  name: 'Lyon Blades',
  tournament_id: T,
  out_status: status,
  out_since: since,
});

/** One answer of `teams`, in turn. */
export const answer = (row: SupabaseRow | null): ChainResult => ({ data: row, error: null });

/** Lyon in, the write taken, Lyon read out after the follow: the door's three `teams` answers. */
export const TAKEN_OUT = (status: TeamOutStatus = 'withdrawn'): ChainResult[] => [
  answer(lyonRow()),
  answer({ id: LYON, out_status: status, out_since: NOW }),
  answer(lyonRow(status, NOW)),
];

interface Setup {
  /** The `teams` answers, in turn. */
  teams: ChainResult[];
  bouts?: SupabaseRow[];
  /**
   * `matches` answering in turn instead of `bouts`: for a story whose bout changes during the
   * press (a seeded table keeps a row as it was).
   */
  matchesInTurn?: ChainResult[];
  forfeits?: SupabaseRow[];
  /** The penalty ruleset's forfeit rules, as stored (FFAMHE's by default). */
  rules?: unknown;
  /** The Event's status: `completed` is over. */
  eventStatus?: string;
  superAdmin?: boolean;
  /** The audit line's insert fails (the database down). */
  auditFails?: boolean;
  /** More tables, or a table seeded another way (a bracket after the Pool). */
  more?: Readonly<Record<string, TableSeed>>;
}

/** The real owner of "a Tournament completes by itself" over `db`; its results notice is a double. */
export const tournamentCompletionOver = (db: unknown) =>
  new TournamentCompletionService(
    db as never,
    { resultsPublished: vi.fn(async () => undefined) } as never,
    new FormatProgressService(db as never),
  );

/** The door over the Pool above, the real over-Event guard and the completion owner as spies. */
export function teamDoor(setup: Setup) {
  const db = mockSupabase({
    teams: setup.teams,
    phases: { rows: [{ id: 'p-pool', tournament_id: T, type: 'pool' }] },
    matches: setup.matchesInTurn ?? { rows: setup.bouts ?? [LYON_PARIS, LYON_NICE, LYON_METZ] },
    match_forfeits: {
      rows: setup.forfeits ?? [MARCS_FORFEIT],
      returning: (row) => ({ ...row, id: `f-${String(row['match_id'])}` }),
    },
    tournaments: {
      rows: [{ id: T, event_id: 'e-1', penalty_ruleset_id: null, forfeit_rules: null }],
    },
    events: {
      rows: [{ id: 'e-1', status: setup.eventStatus ?? 'in_progress', penalty_ruleset_id: null }],
    },
    penalty_rulesets: {
      rows: [
        {
          id: 'built-in',
          built_in: true,
          owner_organization_id: null,
          first_black_card_forfeit: 'match',
          second_black_card_forfeit: 'tournament',
          forfeit_rules: setup.rules ?? FFAMHE_FORFEIT_RULES,
        },
      ],
    },
    platform_roles: { rows: setup.superAdmin ? [{ user_id: USER, role: 'super_admin' }] : [] },
    audit_log: setup.auditFails
      ? [{ data: null, error: { code: '08006', message: 'connection failure' } }]
      : { rows: [] },
    ...setup.more,
  });
  const completion = {
    onMatchCompleted: vi.fn(async (_matchId: string) => false),
    onBoutPutBack: vi.fn(async (_matchId: string) => undefined),
    pistesMoveOn: vi.fn((_matchIds: readonly string[]) => undefined),
  };
  const service = new TeamStatusService(
    db as never,
    undefined as never,
    undefined as never,
    completion as never,
    new FrozenResultsGuard(db as never, {} as never),
    tournamentCompletionOver(db),
  );
  const press = (body: SetTeamOutDto) => service.setOut(T, LYON, body, USER);
  return { db, service, completion, press };
}

/** FFAMHE's forfeit rules with one reason's rule changed. */
export const rulesWith = (
  reason: keyof ForfeitRules['reasons'],
  rule: Partial<ForfeitRules['reasons']['voluntary']>,
): ForfeitRules => ({
  ...FFAMHE_FORFEIT_RULES,
  reasons: {
    ...FFAMHE_FORFEIT_RULES.reasons,
    [reason]: { ...FFAMHE_FORFEIT_RULES.reasons[reason], ...rule },
  },
});

type Db = ReturnType<typeof teamDoor>['db'];

/** Every write of the door but the audit line: nothing written means this is empty. */
export const boutAndStatusWrites = (db: Db) =>
  ['teams', 'matches', 'match_forfeits'].flatMap((table) => writesTo(db, table));

// ── Bring back (D4) ──────────────────────────────────────────────────────────────

export const BACK = { outStatus: null, expected: 'withdrawn' } as const;
/** Lyon went out at 09:45; Marc brings it back at 10:00 (`NOW`). */
export const LYON_SINCE = '2026-12-10T09:45:00.000Z';

/** Lyon–Paris before Lyon's status forfeit, and after it: 0-6 for Paris. */
export const PARIS_BEFORE = {
  status: 'scheduled',
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
};
export const PARIS_FORFEITED = {
  status: 'completed',
  red_score: 0,
  blue_score: 6,
  winner_registration_id: null,
  winner_team_id: PARIS,
  ended_at: LYON_SINCE,
  end_reason: 'forfeit',
};
export const LYON_PARIS_FORFEITED = bout('m-paris', LYON, PARIS, PARIS_FORFEITED);

/** Lyon's status record on Lyon–Paris, live unless `over` says. */
export const lyonsRecord = (over: SupabaseRow = {}): SupabaseRow => ({
  id: 'f-auto',
  match_id: 'm-paris',
  tournament_id: T,
  forfeiting_registration_id: null,
  forfeiting_team_id: LYON,
  winner_registration_id: null,
  winner_team_id: PARIS,
  reason: 'voluntary',
  forfeiting_score: 0,
  opponent_score: 6,
  auto_created: true,
  previous_match_state: PARIS_BEFORE,
  resulting_match_state: PARIS_FORFEITED,
  replaced_at: null,
  voided_at: null,
  voided_by_return: false,
  ...over,
});

/** Lyon out, the write taken, Lyon read in after the follow; then `more` answers. */
export const BROUGHT_BACK = (...more: ReturnType<typeof answer>[]) => [
  answer(lyonRow('withdrawn', LYON_SINCE)),
  answer({ id: LYON, out_status: null, out_since: null }),
  answer(lyonRow()),
  ...more,
];
/** The out teams facing Lyon on the bouts put back: none. */
export const NO_OUT_OPPONENT = { data: [], error: null };

/** The void of Lyon's record by its return, as `stampForfeitVoided` writes it. */
export const VOIDED_BY_RETURN = {
  voided_at: NOW,
  voided_by_user_id: USER,
  voided_by_staff_account_id: null,
  updated_at: NOW,
  voided_by_return: true,
};
