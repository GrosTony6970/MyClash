import {
  mockSupabase,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { TeamDrawService } from './team-draw.service';
import { snapshotOf } from './teams.members.composition.fixtures';

/**
 * The world of the Team draw's tests (slice 5): Marc's Event, a team Tournament of threes, its
 * people. Invented names; a HEMA Ratings id is `h-` and the first name.
 */

export type Row = Record<string, unknown>;
const EV = '11111111-1111-4111-8111-111111111111';
export const T = '55555555-5555-4555-8555-555555555555';
export const USER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

/** A Person of the Event: her first name is her HEMA Ratings id after `h-`. */
export const person = (n: number, given: string, family: string, hema = true): Row => ({
  id: id(n),
  event_id: EV,
  given_name: given,
  family_name: family,
  club_id: 'club-lyon',
  clubs: { name: 'Lyon AMHE' },
  hema_ratings_id: hema ? `h-${given.toLowerCase()}` : null,
  global_persons: null,
});

export const ANNA = person(1, 'Anna', 'Martin');
export const BEN = person(2, 'Ben', 'Roux');
export const YANN = person(3, 'Yann', 'Petit');
export const HUGO = person(4, 'Hugo', 'Blanc');
/** Eighteen more, for a whole draw. */
export const CROWD = Array.from({ length: 18 }, (_, i) => person(100 + i, `P${i}`, 'Crowd', false));

interface World {
  tournament?: Row;
  people?: Row[];
  slots?: Row[];
  teams?: Row[];
  snapshot?: TableSeed;
  draw?: (args: Row) => ChainResult;
  /** `pool_members` and `bracket_slots` rows: a row of either with a team is a draw made. */
  pooled?: Row[];
  slotted?: Row[];
  /** The most rows the server answers to one read of the people and of the seats; none: no bound. */
  maxRows?: number;
}

export function setup(world: World = {}) {
  const teams: Row[] = (world.teams ?? []).map((team, at) => ({
    id: `team-${at}`,
    team_slots: [],
    ...team,
  }));
  const db = mockSupabase(
    {
      tournaments: {
        rows: [
          {
            id: T,
            event_id: EV,
            entrant_kind: 'team',
            weapon: 'Longsword',
            team_default_size: 3,
            team_rules: [],
            ...world.tournament,
          },
        ],
      },
      persons: { rows: world.people ?? [ANNA, BEN, YANN, HUGO], maxRows: world.maxRows },
      team_slots: {
        rows: (world.slots ?? []).map((slot, at) => ({ id: `slot-${at}`, ...slot })),
        maxRows: world.maxRows,
      },
      teams: { rows: teams },
      pool_members: { rows: world.pooled ?? [] },
      bracket_slots: { rows: world.slotted ?? [] },
      weapon_catalog: {
        rows: [
          { name: 'Longsword', active: true, hema_ratings_names: ['Longsword'] },
          { name: 'Rapier', active: true, hema_ratings_names: ['Single Rapier'] },
        ],
      },
      hema_ratings_snapshots: world.snapshot ?? snapshotOf({ anna: 1640, yann: 1580 } as never),
      audit_log: { data: null, error: null },
    },
    { draw_teams: world.draw ?? (() => ({ data: [id(901), id(902)], error: null })) },
  );
  const service = { service: db.service } as never;
  return { db, teams, drawing: new TeamDrawService(service, new HemaRatingsService(service)) };
}

export const drawArgs = (db: ReturnType<typeof mockSupabase>, call = 0) =>
  db.rpc.mock.calls.filter(([name]) => name === 'draw_teams')[call]?.[1] as Row | undefined;
export const membersOf = (args: Row | undefined) =>
  ((args?.['p_teams'] ?? []) as Row[]).map((team) =>
    (team['members'] as Row[]).map((m) => m['person_id']),
  );
