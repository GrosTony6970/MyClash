// The rows of the "Open des Deux Rives" as the recap reads them, for the tests of `modules/recap`. It imports
// the Supabase double (vitest), so it is named in tsconfig.build.json's exclude list.
import type { Mock } from 'vitest';
import type {
  ChainResult,
  SeededTable,
  SupabaseChain,
  SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  type EmbedNode,
  columnsFromSelect,
  embedsFromSelect,
} from '../../common/testing/supabase-select-parse';
import type {
  CrewBoutRow,
  EntryRow,
  EventRow,
  FoughtRow,
  PersonRows,
  SeatRow,
  SessionRow,
  TaughtRow,
  TeamRow,
  TournamentRow,
  WorkshopRow,
} from './recap-parts';

export const OPEN = 'e-open';

export const eventRow = (over: Partial<EventRow> = {}): EventRow => ({
  id: OPEN,
  status: 'running',
  start_date: '2026-12-26',
  end_date: '2026-12-27',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
  ...over,
});

const eventEmbed = ({ id, status, event_kind }: EventRow) => ({ id, status, event_kind });

export const tournament = (
  id: string,
  status: string,
  event: EventRow = eventRow(),
): TournamentRow => ({ id, status, events: eventEmbed(event) });

export const fight = (id: string, over: Partial<FoughtRow> = {}): FoughtRow => ({
  id,
  started_at: '2026-12-26T09:00:00Z',
  end_reason: null,
  ...over,
});
/** A forfeit entered before the Start: nobody fought. */
export const gaveUp = (id: string) => fight(id, { started_at: null, end_reason: 'forfeit' });

export const entry = (status: string, of: TournamentRow, bouts: FoughtRow[] = []) => ({
  entry: { id: `r-${of.id}`, person_id: 'p-lea', status, tournaments: of } satisfies EntryRow,
  bouts,
});

export const inTeam = (
  of: TournamentRow,
  bouts: FoughtRow[] = [],
  { outStatus = null, seated = true }: { outStatus?: string | null; seated?: boolean } = {},
) => ({
  team: {
    id: `team-${of.id}`,
    name: 'Les Deux Rives',
    out_status: outStatus,
    tournaments: { ...of, name: 'Team Open', weapon: 'Sabre' },
  } satisfies TeamRow,
  seated,
  bouts,
});

export const crewBout = (
  id: string,
  of: TournamentRow,
  over: Partial<CrewBoutRow> = {},
): CrewBoutRow => ({
  ...fight(id),
  pool_id: null,
  lice_id: 'l-1',
  status: 'completed',
  phases: { tournaments: of },
  ...over,
});

export const session = (id: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id,
  starts_at: '2026-12-26T14:00:00Z',
  ends_at: '2026-12-26T16:00:00Z',
  status: 'scheduled',
  ...over,
});

export const workshop = (
  id: string,
  over: Partial<WorkshopRow> = {},
  event: EventRow = eventRow(),
): WorkshopRow => ({
  id,
  status: 'published',
  duration_minutes: null,
  events: eventEmbed(event),
  ...over,
});

export const seat = (
  of: SessionRow,
  { by = workshop('w-1'), ticked = false }: { by?: WorkshopRow; ticked?: boolean } = {},
): SeatRow => ({
  id: `seat-${of.id}`,
  user_id: 'p-lea',
  workshop_session_id: of.id,
  checked_in_at: ticked ? '2026-12-26T14:05:00Z' : null,
  check_in_source: ticked ? 'hand' : null,
  workshop_sessions: { ...of, workshops: by },
});

export const teaches = (
  sessions: SessionRow[],
  by: WorkshopRow = workshop('w-taught'),
): TaughtRow => ({
  id: `lead-${by.id}`,
  global_person_id: 'gp-lea',
  workshops: { ...by, workshop_sessions: sessions },
});

/** Somebody who did nothing at a running Event, and what the case adds. */
export const did = (over: Partial<PersonRows> = {}): PersonRows => ({
  event: eventRow(),
  entries: [],
  teams: [],
  crewBouts: [],
  seats: [],
  tickedByHand: new Set(),
  taught: [],
  ...over,
});

/** A bout as the table holds it, between a red and a blue side, on piste 1. */
export const boutRow = (
  id: string,
  of: TournamentRow,
  sides: { red?: string; blue?: string; teams?: boolean } = {},
  over: SupabaseRow = {},
): SupabaseRow => ({
  ...crewBout(id, of),
  scheduled_at: '2026-12-26T09:00:00Z',
  ended_at: '2026-12-26T09:10:00Z',
  red_registration_id: sides.teams ? null : (sides.red ?? 'r-marc'),
  blue_registration_id: sides.teams ? null : (sides.blue ?? 'r-hugo'),
  red_team_id: sides.teams ? 'team-rives' : null,
  blue_team_id: sides.teams ? 'team-other' : null,
  ...over,
});

export const dutyRow = (id: string, profileId: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  person_id: profileId,
  event_id: OPEN,
  scope_type: 'match',
  role: null,
  match_id: 'm-crew',
  pool_id: null,
  lice_id: null,
  ...over,
});

const LONGSWORD = tournament('t-longsword', 'completed');
const MELEE = tournament('t-teams', 'completed');

/**
 * The Event on 26 December in the evening. Léa fought the longsword and a team bout, was at the table of a bout,
 * followed a Workshop and taught another: all of it is over, and the Event still runs. Each table's rows.
 */
export function openTables(event: EventRow = eventRow()) {
  const seeded = (...rows: SupabaseRow[]): SeededTable & { rows: SupabaseRow[] } => ({ rows });
  return {
    events: seeded(event),
    persons: seeded({ id: 'p-lea', event_id: OPEN, claimed_by_user_id: 'u-lea' }),
    global_persons: seeded({ id: 'gp-lea', claimed_by_user_id: 'u-lea' }),
    registrations: seeded({
      id: 'r-lea',
      person_id: 'p-lea',
      status: 'checked_in',
      tournaments: LONGSWORD,
    }),
    matches: seeded(
      boutRow('m-lea', LONGSWORD, { blue: 'r-lea' }),
      boutRow('m-team', MELEE, { teams: true }),
      boutRow('m-crew', LONGSWORD),
    ),
    team_slots: seeded({
      id: 'slot-lea',
      person_id: 'p-lea',
      team_id: 'team-rives',
      tournament_id: MELEE.id,
      position: 1,
      created_at: '2026-12-01T10:00:00Z',
      retired_at: null,
      teams: { name: 'Les Deux Rives' },
    }),
    teams: seeded({ id: 'team-rives', out_status: null, tournaments: MELEE }),
    match_lineups: seeded(),
    exchanges: seeded(),
    referee_assignments: seeded(dutyRow('d-lea', 'gp-lea', { role: 'arbitre_table' })),
    workshop_enrollments: seeded({ ...seat(session('s-followed')), status: 'confirmed' }),
    workshop_instructors: seeded(teaches([session('s-taught')])),
    workshops: seeded({
      id: 'w-taught',
      event_id: OPEN,
      workshop_instructors: [{ id: 'lead-w-taught', global_person_id: 'gp-lea' }],
    }),
  };
}

/** A row as the database answers it: the columns the select names, and no other. */
function cut(row: SupabaseRow, columns: readonly string[], embeds: readonly EmbedNode[]) {
  const kept: SupabaseRow = {};
  for (const column of columns) kept[column] = row[column];
  for (const { target, ...of } of embeds) {
    const value = row[target];
    const one = (inner: unknown) => inner && cut(inner as SupabaseRow, of.columns, of.embeds);
    kept[target] = Array.isArray(value) ? value.map(one) : one(value);
  }
  return kept;
}

/**
 * Makes a `from()` double answer each row cut to the columns that the select names, so that a column nobody
 * asked for is undefined, as with the database. The double alone answers the whole seeded row.
 */
export function onlySelected(from: Mock<(table: string) => SupabaseChain>): void {
  const ask = from.getMockImplementation()!;
  from.mockImplementation((table) => {
    const chain = ask(table);
    const { then } = chain;
    let select = '';
    const choose = chain.select.getMockImplementation() as (...args: unknown[]) => unknown;
    chain.select.mockImplementation((...args: unknown[]) => {
      select = String(args[0]);
      return choose(...args);
    });
    const cutRead = (read: ChainResult): ChainResult => {
      if (!Array.isArray(read.data)) return read;
      const [columns, embeds] = [columnsFromSelect(select, {}), embedsFromSelect(select, {})];
      return { ...read, data: read.data.map((row: SupabaseRow) => cut(row, columns, embeds)) };
    };
    const answer = () => then.call(chain, cutRead as never) as PromiseLike<ChainResult>;
    chain.then = ((resolve, reject) => answer().then(resolve, reject)) as typeof chain.then;
    return chain;
  });
}
