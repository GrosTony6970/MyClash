/**
 * A Tournament for the stories of the one caller of the Pool writers (slice 9, ruling 1375): Lyon
 * Blades, Paris Fers and Nice Lames for a team Tournament, Anna, Ben and Carla for an individual
 * one. The real `PhasesService` writes over one database double whose phases and bouts are the
 * ones its call of `generate_pools` wrote (the double keeps a seeded table as it was; these tables
 * read the writes back), and the real status owners follow. `lateOut`: Lyon (or Anna) goes out as the
 * bouts are written, as Marc's press landing after the writer's draw read and before its write (Race 5).
 */
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { vi, type Mock, type MockInstance } from 'vitest';
import {
  mockSupabase,
  queriedTables,
  scopedTo,
  type RecordedWrite,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import {
  generatePoolsDouble,
  type GeneratePoolsDouble,
} from '../../common/testing/generate-pools-double';
import { fighterStatusOver, statusCollaborators } from '../matches/fighter-status.fixtures';
import type { FighterStatusService } from '../matches/fighter-status.service';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { PhasesService } from '../phases/phases.service';
import { TeamStatusService } from '../teams/team-status.service';
import { BoutWritesService } from './bout-writes.service';

export const T = 't-longsword';
export const USER = 'u-marc';
/** The server's now: Lyon's (or Anna's) spell out starts here. */
export const NOW = '2026-12-10T10:00:00.000Z';
/** The rules in force, as read for the built-in penalty ruleset. */
export const RULES = {
  ...FFAMHE_FORFEIT_RULES,
  firstBlackCard: 'match',
  secondBlackCard: 'tournament',
};
/** A bout not fought, as a forfeit's record keeps it. */
export const SCHEDULED = {
  status: 'scheduled',
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
};
/** The columns a bout insert leaves to their default. */
export const UNFOUGHT = {
  swiss_round_id: null,
  red_registration_id: null,
  red_team_id: null,
  blue_registration_id: null,
  blue_team_id: null,
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
};

/** Lyon's status record on one of its bouts, whole, written for Marc: the other team wins 6-0. */
export const lyonsRecord = (bout: SupabaseRow) => ({
  match_id: bout['id'],
  tournament_id: T,
  forfeiting_registration_id: null,
  forfeiting_team_id: 'lyon',
  winner_registration_id: null,
  winner_team_id: bout['red_team_id'] === 'lyon' ? bout['blue_team_id'] : bout['red_team_id'],
  reason: 'voluntary',
  score_policy: 'fixed_loss',
  forfeiting_score: 0,
  opponent_score: 6,
  can_continue: false,
  auto_created: true,
  parent_forfeit_id: null,
  previous_match_state: SCHEDULED,
  by_user_id: USER,
  staff_account_id: null,
});

type Kind = 'team' | 'individual';
export interface WorldOptions {
  lateOut?: boolean;
  /** A Pool phase stands already: Generate is refused 409. */
  phaseExists?: boolean;
}

/** The bouts written so far, read back as the database would hold them. */
function written(writes: () => RecordedWrite[], generated: GeneratePoolsDouble) {
  const updated = (row: SupabaseRow) =>
    writes()
      .filter((w) => w.table === 'matches' && w.op === 'update' && scopedTo(w, 'id') === row['id'])
      .reduce((now, w) => ({ ...now, ...(w.row as SupabaseRow) }), row);
  const bouts = () =>
    generated.written.matches.map((row, i) => updated({ ...UNFOUGHT, ...row, id: `m-${i + 1}` }));
  return { bouts, phases: () => generated.written.phases };
}

/** The three entrants; the first goes out as the bouts are written when `lateOut`. */
function entrants(kind: Kind, late: () => boolean): Record<string, TableSeed> {
  const side = (id: string, seed: number): SupabaseRow =>
    kind === 'team'
      ? { id, seed, created_at: '2026-11-01T08:00:00.000Z', tournament_id: T, name: id }
      : { id, seed, bib_number: null, tournament_id: T, status: 'checked_in' };
  const ids = kind === 'team' ? ['lyon', 'paris', 'nice'] : ['anna', 'ben', 'carla'];
  const outCols = kind === 'team' ? { out_status: 'withdrawn' } : { status: 'withdrawn' };
  const extra =
    kind === 'team'
      ? { color: null, logo_url: null, out_status: null, out_since: null }
      : {
          out_since: null,
          persons: { club_id: null, hema_ratings_id: null, global_persons: null },
        };
  const rows = ids.map((id, i) => ({ ...side(id, i + 1), ...extra }));
  return {
    [kind === 'team' ? 'teams' : 'registrations']: {
      get rows() {
        return rows.map((row, i) =>
          i === 0 && late() ? { ...row, ...outCols, out_since: NOW } : row,
        );
      },
    },
  };
}

/** The Tournament, its Event and the built-in penalty ruleset. */
export function tournamentTables(kind: Kind): Record<string, TableSeed> {
  return {
    tournaments: {
      rows: [
        {
          id: T,
          weapon: null,
          event_id: 'e-1',
          entrant_kind: kind,
          events: { organization_id: 'org-1' },
          ruleset_code: 'TF_v1',
          ruleset_version: '1.1.0',
          penalty_ruleset_id: null,
          forfeit_rules: null,
        },
      ],
    },
    events: { rows: [{ id: 'e-1', status: 'in_progress', penalty_ruleset_id: null }] },
    penalty_rulesets: {
      rows: [
        {
          id: 'built-in',
          built_in: true,
          owner_organization_id: null,
          first_black_card_forfeit: 'match',
          second_black_card_forfeit: 'tournament',
          forfeit_rules: FFAMHE_FORFEIT_RULES,
        },
      ],
    },
  };
}

/** The tables the writer and the follow write: each read gives back what was written. */
function boutTables(
  back: ReturnType<typeof written>,
  opts: WorldOptions,
): Record<string, TableSeed> {
  const old = opts.phaseExists ? [{ id: 'phase-old', tournament_id: T, type: 'pool' }] : [];
  return {
    phases: {
      get rows() {
        return [...old, ...back.phases()];
      },
    },
    // No programme: the warning at the draw (ruling 76) finds no block and says nothing.
    event_programme_blocks: { rows: [] },
    matches: {
      get rows() {
        return back.bouts();
      },
    },
    match_forfeits: {
      rows: [],
      returning: (row) => ({ ...row, id: `f-${String(row['match_id'])}` }),
    },
    audit_log: { rows: [] },
  };
}

/** What `owners` gives: its type named, as an export's must be. */
interface Owners {
  teams: TeamStatusService;
  fighters: FighterStatusService;
  settle: MockInstance<FighterStatusService['settle']>;
  completion: {
    onMatchCompleted: Mock<(matchId: string) => Promise<boolean>>;
    onBoutPutBack: Mock<(matchId: string) => Promise<undefined>>;
    pistesMoveOn: Mock<(matchIds: readonly string[]) => undefined>;
  };
}

/** The status owners over `db`: the team's real, the Fighter's real with its settle spied. */
export function owners(db: ReturnType<typeof mockSupabase>): Owners {
  const completion = {
    onMatchCompleted: vi.fn(async (_matchId: string) => false),
    onBoutPutBack: vi.fn(async (_matchId: string) => undefined),
    pistesMoveOn: vi.fn((_matchIds: readonly string[]) => undefined),
  };
  const guard = new FrozenResultsGuard(db as never, {} as never);
  const teams = new TeamStatusService(
    db as never,
    undefined as never,
    undefined as never,
    completion as never,
    guard,
    undefined as never,
  );
  const fighters = fighterStatusOver(db, statusCollaborators());
  const settled = { before: 'withdrawn', after: 'withdrawn', forfeited: 1, broughtBack: 0 };
  const settle = vi.spyOn(fighters, 'settle').mockResolvedValue({ ...settled, moved: true });
  return { teams, fighters, settle, completion };
}

/** The world of `kind`: the database, the writer, the owners and `BoutWritesService` over them. */
export function boutWritesWorld(kind: Kind, opts: WorldOptions = {}) {
  let writes: RecordedWrite[] = [];
  const generated = generatePoolsDouble(kind);
  const back = written(() => writes, generated);
  const late = () => opts.lateOut === true && back.bouts().length > 0;
  const [tables, rpcs] = withStampedRules({
    ...tournamentTables(kind),
    ...entrants(kind, late),
    ...boutTables(back, opts),
  });
  const db = mockSupabase(tables, { ...rpcs, ...generated.answers });
  writes = db.writes;
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const placement = { placeMatches: vi.fn(async () => undefined) };
  const phases = new PhasesService(db as never, placement as never, undefined, orgs as never);
  const { teams, fighters, settle, completion } = owners(db);
  // How many reads the writer made: the ones after it are the follow's.
  let readsOfWriter = 0;
  const writer = phases.generatePools.bind(phases);
  vi.spyOn(phases, 'generatePools').mockImplementation(async (...args) => {
    const answer = await writer(...args);
    readsOfWriter = db.from.mock.calls.length;
    return answer;
  });
  const boutWrites = new BoutWritesService(
    db as never,
    phases,
    {} as never,
    fighters,
    teams,
    {} as never,
    {} as never,
    {} as never,
  );
  const dto = kind === 'team' ? ({ poolCount: 1, teamSpread: 'seed' } as const) : { poolCount: 1 };
  return {
    db,
    teams,
    /** What each settle of the Fighter follow was asked. */
    settled: () => settle.mock.calls.map(([input]) => input),
    completion,
    bouts: back.bouts,
    afterWriter: () => queriedTables(db.from).slice(readsOfWriter),
    generate: () => boutWrites.generatePools(T, dto, false, USER),
  };
}
