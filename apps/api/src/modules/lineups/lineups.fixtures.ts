/**
 * The seeded database and the doubles the line-up tests share. `record_match_lineup` is a double
 * that does what 0296 does to the rows. Test-only; it is excluded from the build.
 */
import { vi } from 'vitest';
import {
  mockSupabase,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import type { ScoringActor } from '../staff/staff.service';
import type { CreateLineupDto } from './dto/lineups.dto';
import { LineupsService } from './lineups.service';

export const LYON = 'd0000000-0000-4000-8000-00000000000a';
export const PARIS = 'd0000000-0000-4000-8000-00000000000b';
export const NANTES = 'd0000000-0000-4000-8000-00000000000c';
export const ANNA = 'e0000000-0000-4000-8000-00000000000a';
export const BEN = 'e0000000-0000-4000-8000-00000000000b';
export const MARC = 'e0000000-0000-4000-8000-00000000000c';
export const REMOVED = 'e0000000-0000-4000-8000-00000000000d';
export const SUPER_ADMIN = 'a0000000-0000-4000-8000-000000000002';
export const TAP = 'f0000000-0000-4000-8000-000000000001';
/** The pad's earlier tap of the turn, which `TAP` may correct. */
export const FIRST = 'f0000000-0000-4000-8000-000000000002';

/** The server's now. The tap below is five seconds old when it is sent. */
export const NOW = '2026-12-01T10:00:00.000Z';
export const PLACED = '2026-12-01T09:59:55.000Z';

export const PAD: ScoringActor = { staffAccountId: 'staff-1', canOverrideLocked: false };

/** Every column `match_lineups` is read by, and the name. */
export const LINEUP_SELECT =
  'id, match_id, team_id, turn, position, team_slot_id, occurred_at, recorded_at, voided, duel, team_slots(person_id, persons(given_name, family_name))';

/** Anna and Ben are of Lyon, Marc is of Paris; a force delete dropped the name of Lyon's fourth. */
const SLOTS: Record<string, SupabaseRow> = {
  [ANNA]: {
    id: ANNA,
    team_id: LYON,
    person_id: 'p-anna',
    persons: { given_name: 'Anna', family_name: 'A' },
  },
  [BEN]: {
    id: BEN,
    team_id: LYON,
    person_id: 'p-ben',
    persons: { given_name: 'Ben', family_name: 'B' },
  },
  [MARC]: {
    id: MARC,
    team_id: PARIS,
    person_id: 'p-marc',
    persons: { given_name: 'Marc', family_name: 'M' },
  },
  [REMOVED]: { id: REMOVED, team_id: LYON, person_id: null, persons: null },
};

/** A row as the table holds it, its times as PostgREST writes them, with its embed. */
export const stored = (over: SupabaseRow = {}): SupabaseRow => {
  const row: SupabaseRow = {
    id: 'lineup-1',
    client_uuid: TAP,
    match_id: 'm1',
    team_id: LYON,
    turn: 1,
    position: 1,
    team_slot_id: ANNA,
    occurred_at: '2026-12-01T09:59:55+00:00',
    recorded_at: '2026-12-01T10:00:00.123456+00:00',
    by_user_id: null,
    staff_account_id: 'staff-1',
    voided: false,
    voided_reason: null,
    duel: null,
    ...over,
  };
  return { ...row, team_slots: SLOTS[String(row['team_slot_id'])] ?? null };
};

/** `stored()` as both doors answer it. */
export const WIRE = {
  id: 'lineup-1',
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: ANNA,
  name: 'Anna A',
  removed: false,
  occurredAt: PLACED,
  recordedAt: '2026-12-01T10:00:00.123Z',
  voided: false,
  duel: null,
};

/**
 * 0296's write over `rows`: the later tap of a live turn wins, or the one that names the stored tap
 * as the tap it corrects, its duel with it (0302); the turn's time never goes back; the live row is
 * the answer.
 */
function recorded(rows: SupabaseRow[]) {
  return (args: Record<string, unknown>): ChainResult => {
    const sent = {
      client_uuid: args['p_client_uuid'],
      match_id: args['p_match_id'],
      team_id: args['p_team_id'],
      turn: args['p_turn'],
      position: args['p_position'],
      team_slot_id: args['p_team_slot_id'],
      occurred_at: args['p_occurred_at'],
      by_user_id: args['p_by_user_id'],
      staff_account_id: args['p_staff_account_id'],
      duel: args['p_duel'],
    };
    const at = rows.findIndex(
      (row) =>
        !row['voided'] &&
        row['match_id'] === sent.match_id &&
        row['team_id'] === sent.team_id &&
        row['turn'] === sent.turn,
    );
    const live = rows[at];
    const later =
      live && Date.parse(String(live['occurred_at'])) < Date.parse(String(sent.occurred_at));
    const corrects = live && live['client_uuid'] === args['p_rewrites'];
    if (!live) rows.push(stored({ id: 'lineup-new', ...sent }));
    else if (later || corrects) {
      const occurred_at = later ? sent.occurred_at : live['occurred_at'];
      rows[at] = stored({ ...live, ...sent, occurred_at });
    }
    const { team_slots: _embed, ...bare } = (live ? rows[at] : rows.at(-1)) as SupabaseRow;
    return { data: [bare], error: null };
  };
}

export interface Setup {
  rows?: SupabaseRow[];
  bout?: SupabaseRow;
  eventStatus?: string;
  /** When the bout was last reset. */
  resetAt?: string;
  /** Left out: a read of them answers the rows above. */
  teamSlots?: TableSeed;
  /** The answers of the first calls of the function, in order; the next ones write the rows. */
  answers?: Array<ChainResult | ((rows: SupabaseRow[]) => ChainResult)>;
}

export function setup(s: Setup = {}) {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
  const rows = s.rows ?? [];
  const write = recorded(rows);
  const answers = [...(s.answers ?? [])];
  const db = mockSupabase(
    {
      match_lineups: { rows },
      matches: {
        rows: [
          {
            id: 'm1',
            status: 'running',
            phase_id: 'phase-1',
            locked_at: null,
            red_team_id: LYON,
            blue_team_id: PARIS,
            ...s.bout,
          },
        ],
      },
      match_events: {
        rows: s.resetAt
          ? [{ match_id: 'm1', type: 'reset_match', sequence: 4, occurred_at: s.resetAt }]
          : [],
      },
      team_slots: s.teamSlots ?? { rows: Object.values(SLOTS) },
      phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1' }] },
      tournaments: { rows: [{ id: 'tournament-1', event_id: 'event-1' }] },
      events: { rows: [{ id: 'event-1', status: s.eventStatus ?? 'running' }] },
      platform_roles: { rows: [{ user_id: SUPER_ADMIN, role: 'super_admin' }] },
    },
    {
      record_match_lineup: (args) => {
        const answer = answers.shift();
        if (!answer) return write(args);
        return typeof answer === 'function' ? answer(rows) : answer;
      },
    },
  );
  const service = new LineupsService(db as never, new FrozenResultsGuard(db as never, {} as never));
  const send = (over: Partial<CreateLineupDto> = {}, actor = PAD, matchId = 'm1') =>
    service.createLineup(matchId, dto(over), actor);
  /** The arguments of each call of the function. */
  const calls = () => db.rpc.mock.calls.map(([, args]) => args as Record<string, unknown>);
  return { db, rows, service, send, calls };
}

/** Lyon's "Who starts?": Anna at number 1. Tapped five seconds before it is sent, by any clock. */
export const dto = (over: Partial<CreateLineupDto> = {}): CreateLineupDto => ({
  clientUuid: TAP,
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: ANNA,
  occurredAt: '2026-12-01T13:00:00.000Z',
  sentAt: '2026-12-01T13:00:05.000Z',
  ...over,
});

/** What a door threw, or null when it answered. */
export const refusalOf = (sent: Promise<unknown>) =>
  sent.then(
    () => null,
    (error: unknown) => error,
  );
