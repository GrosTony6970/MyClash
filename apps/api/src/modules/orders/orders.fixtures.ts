/**
 * The seeded database and the doubles the orders tests share. `record_match_orders` is a double
 * that does what 0301 does to the rows (its own pair, the deferred key of a member's row, the live
 * pair and "Enter again"). Test-only; it is excluded from the build.
 */
import { vi } from 'vitest';
import type { TeamOrder } from '@myclash/types/lineups';
import {
  mockSupabase,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import type { ScoringActor } from '../staff/staff.service';
import type { CreateOrdersDto } from './dto/orders.dto';
import { OrdersService } from './orders.service';

export const LYON = 'd0000000-0000-4000-8000-00000000000a';
export const PARIS = 'd0000000-0000-4000-8000-00000000000b';
export const NANTES = 'd0000000-0000-4000-8000-00000000000c';
export const ANNA = 'e0000000-0000-4000-8000-00000000000a';
export const BEN = 'e0000000-0000-4000-8000-00000000000b';
export const DAN = 'e0000000-0000-4000-8000-00000000000e';
export const MARC = 'e0000000-0000-4000-8000-00000000000c';
export const REMOVED = 'e0000000-0000-4000-8000-00000000000d';
export const SUPER_ADMIN = 'a0000000-0000-4000-8000-000000000002';
/** The pad's id of the pair this tests sends. */
export const PAIR = 'f0000000-0000-4000-8000-000000000001';
/** Another tablet's pair, or the one "Enter again" replaces. */
export const OTHER = 'f0000000-0000-4000-8000-000000000002';

export const NOW = '2026-12-01T10:00:00.000Z';
export const PAD: ScoringActor = { staffAccountId: 'staff-1', canOverrideLocked: false };

/** Anna, Ben and Dan (a Reserve) are of Lyon, Marc is of Paris; a force delete dropped one name. */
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
  [DAN]: {
    id: DAN,
    team_id: LYON,
    person_id: 'p-dan',
    persons: { given_name: 'Dan', family_name: 'D' },
  },
  [MARC]: {
    id: MARC,
    team_id: PARIS,
    person_id: 'p-marc',
    persons: { given_name: 'Marc', family_name: 'M' },
  },
  [REMOVED]: { id: REMOVED, team_id: LYON, person_id: null, persons: null },
};

/** The embed of a member's row, as `ORDERS_SELECT` names it. */
const embedOf = (teamSlotId: unknown) => {
  const slot = SLOTS[String(teamSlotId)];
  return slot ? { person_id: slot['person_id'], persons: slot['persons'] } : null;
};

/**
 * A row of `match_orders` as the read answers it: exactly the columns of `ORDERS_SELECT`, its
 * embed included, plus `voided`, the column the read filters on, which nothing maps.
 */
export const stored = (over: SupabaseRow = {}): SupabaseRow => {
  const row: SupabaseRow = {
    id: 'order-1',
    match_id: 'm1',
    team_id: LYON,
    place: 1,
    position: 1,
    team_slot_id: null,
    client_uuid: PAIR,
    recorded_at: '2026-12-01T10:00:00.123456+00:00',
    voided: false,
    ...over,
  };
  return { ...row, team_slots: embedOf(row['team_slot_id']) };
};

/** Lyon: Ben (2), Anna (1), Dan (a Reserve) at 3. Paris: 3, 1, 2, Marc at number 1. */
export const LYON_ORDER: TeamOrder = {
  teamId: LYON,
  places: [
    { position: 2, teamSlotId: BEN },
    { position: 1, teamSlotId: ANNA },
    { position: 3, teamSlotId: DAN },
  ],
};
export const PARIS_ORDER: TeamOrder = {
  teamId: PARIS,
  places: [
    { position: 3, teamSlotId: null },
    { position: 1, teamSlotId: MARC },
    { position: 2, teamSlotId: null },
  ],
};

/** The rows of a pair stored on `matchId`, ids `<prefix>-1` to `-6`. */
export function pairRows(client = PAIR, matchId = 'm1', prefix = 'order'): SupabaseRow[] {
  let n = 0;
  return [LYON_ORDER, PARIS_ORDER].flatMap(({ teamId, places }) =>
    places.map((place, index) =>
      stored({
        id: `${prefix}-${++n}`,
        match_id: matchId,
        team_id: teamId,
        place: index + 1,
        position: place.position,
        team_slot_id: place.teamSlotId,
        client_uuid: client,
      }),
    ),
  );
}

/** `pairRows()` as both doors answer it. */
export const WIRE = {
  clientUuid: PAIR,
  recordedAt: '2026-12-01T10:00:00.123Z',
  teams: [
    {
      teamId: LYON,
      places: [
        { position: 2, teamSlotId: BEN, name: 'Ben B', removed: false },
        { position: 1, teamSlotId: ANNA, name: 'Anna A', removed: false },
        { position: 3, teamSlotId: DAN, name: 'Dan D', removed: false },
      ],
    },
    {
      teamId: PARIS,
      places: [
        { position: 3, teamSlotId: null, name: null, removed: false },
        { position: 1, teamSlotId: MARC, name: 'Marc M', removed: false },
        { position: 2, teamSlotId: null, name: null, removed: false },
      ],
    },
  ],
};

const refusedBy = (code: string, message: string) => ({ data: null, error: { code, message } });
export const SLOT_GONE = refusedBy(
  '23503',
  'insert or update on table "match_orders" violates foreign key constraint "match_orders_team_slot_id_fkey"',
);
/** 0301's refusal of an Order that names a row it cannot read (`named.id is null`). */
export const INCOMPLETE = refusedBy(
  '23514',
  "orders_incomplete: a team's order is not each of its numbers once, by its own members",
);

/** A roster save deletes this member's row. */
export const deleteRow = (slots: SupabaseRow[], id: string) =>
  slots.splice(
    slots.findIndex((slot) => slot['id'] === id),
    1,
  );

/**
 * 0301's write over `rows`: a skip and its own pair answer the live pair; a member's row not in
 * `slots` when the call reads them is `orders_incomplete`, as 0301's own read (`named`) answers it
 * (a delete INSIDE the call fails the deferred key, 23503: a test answers that itself); a live pair
 * is refused unless the pair names it, then voided.
 */
function recorded(rows: SupabaseRow[], slots: SupabaseRow[]) {
  return (args: Record<string, unknown>): ChainResult => {
    const matchId = args['p_match_id'];
    const live = () => rows.filter((row) => row['match_id'] === matchId && !row['voided']);
    const bare = (list: SupabaseRow[]) => list.map(({ team_slots: _embed, ...row }) => row);
    if (args['p_skip']) return { data: bare(live()), error: null };
    if (live().some((row) => row['client_uuid'] === args['p_client_uuid'])) {
      return { data: bare(live()), error: null };
    }
    const teams = args['p_orders'] as TeamOrder[];
    const named = teams.flatMap((team) => team.places.flatMap((place) => place.teamSlotId ?? []));
    if (named.some((id) => !slots.some((slot) => slot['id'] === id))) return INCOMPLETE;
    if (live().length > 0) {
      if (live()[0]!['client_uuid'] !== args['p_replaces']) {
        return refusedBy(
          'P0001',
          'orders_already_declared: the orders of this bout are already declared',
        );
      }
      for (const row of live()) row['voided'] = true;
    }
    let n = 0;
    const added = teams.flatMap(({ teamId, places }) =>
      places.map((place, index) =>
        stored({
          id: `order-new-${++n}`,
          match_id: matchId,
          team_id: teamId,
          place: index + 1,
          position: place.position,
          team_slot_id: place.teamSlotId,
          client_uuid: args['p_client_uuid'],
          recorded_at: '2026-12-01T10:00:00.5+00:00',
        }),
      ),
    );
    rows.push(...added);
    return { data: bare(added), error: null };
  };
}

export interface Setup {
  rows?: SupabaseRow[];
  bout?: SupabaseRow;
  eventStatus?: string;
  /** A reset of the bout, at this time. */
  resetAt?: string;
  /** Left out: a read of them answers the rows above. */
  teamSlots?: SupabaseRow[];
  /**
   * The answers of the first calls of the function, in order; the next ones write the rows. A
   * function answer may run the double itself (`write`), after a change to the rows.
   */
  answers?: Array<
    | ChainResult
    | ((rows: SupabaseRow[], slots: SupabaseRow[], write: () => ChainResult) => ChainResult)
  >;
}

export function setup(s: Setup = {}) {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
  const rows = s.rows ?? [];
  const slots = s.teamSlots ?? Object.values(SLOTS);
  const write = recorded(rows, slots);
  const answers = [...(s.answers ?? [])];
  const db = mockSupabase(
    {
      match_orders: { rows },
      matches: {
        rows: [
          {
            id: 'm1',
            status: 'scheduled',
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
      team_slots: { rows: slots } satisfies TableSeed,
      phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1' }] },
      tournaments: { rows: [{ id: 'tournament-1', event_id: 'event-1' }] },
      events: { rows: [{ id: 'event-1', status: s.eventStatus ?? 'running' }] },
      platform_roles: { rows: [{ user_id: SUPER_ADMIN, role: 'super_admin' }] },
    },
    {
      record_match_orders: (args) => {
        const answer = answers.shift();
        if (!answer) return write(args);
        return typeof answer === 'function' ? answer(rows, slots, () => write(args)) : answer;
      },
    },
  );
  const service = new OrdersService(db as never, new FrozenResultsGuard(db as never, {} as never));
  const send = (over: Partial<CreateOrdersDto> = {}, actor = PAD, matchId = 'm1') =>
    service.createOrders(matchId, dto(over), actor);
  /** The arguments of each call of the function. */
  const calls = () => db.rpc.mock.calls.map(([, args]) => args as Record<string, unknown>);
  return { db, rows, slots, service, send, calls };
}

/** Both teams' Orders, red's first, as the pad sends them. */
export const dto = (over: Partial<CreateOrdersDto> = {}): CreateOrdersDto => ({
  clientUuid: PAIR,
  teams: [LYON_ORDER, PARIS_ORDER],
  ...over,
});

/** The skip: "Start without orders". */
export const SKIP: Partial<CreateOrdersDto> = { teams: undefined, skip: true };

/** What a door threw, or null when it answered. */
export const refusalOf = (sent: Promise<unknown>) =>
  sent.then(
    () => null,
    (error: unknown) => error,
  );
