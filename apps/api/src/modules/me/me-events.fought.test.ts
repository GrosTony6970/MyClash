/**
 * `GET /me/events` counts the team bouts she really fought, and lists a Tournament she fought in
 * and left (rulings 1182, 1189, 1194; the 2a plan, call 18). Léa was on Lyon Blades (Slot 3) until
 * 12:00; its bouts of the morning are hers, its next ones are not. The rows build on
 * me-events.drafts.fixtures.ts, as me-events.teams.test.ts.
 */
import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  baseTables,
  clubMember,
  meController,
  scheduleDouble,
  signedIn,
  type Tables,
} from './me-events.drafts.fixtures';
import { readMySeats } from './my-team-seats';

vi.mock('../schedule/duty-windows', () => ({
  resolveDutyWindows: vi.fn(
    async (_db: unknown, _logger: unknown, duties: Array<{ id: string }>) =>
      new Map(duties.map((duty) => [duty.id, { startsAt: null, endsAt: null }])),
  ),
}));

type Row = Record<string, unknown> & { id: string };
const LYON = 'team-lyon';
const PARIS = 'team-paris';
const OTHER = 'team-x';
const NAMES: Record<string, string> = { [LYON]: 'Lyon Blades', [PARIS]: 'Paris Sabres' };
const at = (time: string) => `2027-04-10T${time}:00+00:00`;

const slot = (
  id: string,
  teamId: string,
  over: { from?: string; to?: string; tournamentId?: string; position?: number | null } = {},
): Row => ({
  id,
  person_id: 'p-pub',
  team_id: teamId,
  tournament_id: over.tournamentId ?? 't-team',
  position: over.position === undefined ? 3 : over.position,
  created_at: at(over.from ?? '07:00'),
  retired_at: over.to ? at(over.to) : null,
  teams: { name: NAMES[teamId] },
});
/** A finished bout of two teams; with no record, the roster at `time` fought it. */
const finished = (id: string, time: string, red: string, blue = OTHER): Row => ({
  id,
  status: 'completed',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: red,
  blue_team_id: blue,
  started_at: at(time),
  ended_at: at(time),
});
const next = (id: string, red: string, blue = OTHER): Row => ({
  ...finished(id, '18:00', red, blue),
  status: 'scheduled',
  started_at: null,
  ended_at: null,
});

/** The fixtures' rows, with Léa's team rows and these bouts; no Registration of hers. */
function tablesWith(slots: Row[], bouts: Row[], over: Tables = {}): Tables {
  const tables = baseTables();
  const base = tables['tournaments'] as { rows: Row[] };
  const melee = { event_id: 'e-pub', weapon: 'longsword', status: 'published' };
  return {
    ...tables,
    tournaments: {
      rows: [
        ...base.rows,
        { ...melee, id: 't-team', slug: 't-team', name: 'Team Melee' },
        { ...melee, id: 't-secret', slug: 't-secret', name: 'Team Secret', status: 'draft' },
      ],
    },
    registrations: { rows: [] },
    team_slots: { rows: slots },
    matches: { rows: bouts },
    match_lineups: { rows: [] },
    exchanges: { rows: [] },
    pool_members: {
      rows: [{ registration_id: null, team_id: LYON, pools: { name: 'Pool B' } }],
    },
    ...over,
  };
}
async function spring(tables: Tables) {
  const db = mockSupabase(tables);
  const events = await meController(db, scheduleDouble()).events(signedIn as never);
  const event = events.find((e) => e.event.id === 'e-pub');
  const melee = event?.tournaments.find((t) => t.id === 't-team');
  return { db, event, melee, matches: event?.counts.matches };
}

const LEFT = slot('s-lyon', LYON, { to: '12:00' });

describe('/me/events lists the Tournament she fought in and left', () => {
  it("flags it with her team's name, her Slot then, and the team's Pool; she is a competitor", async () => {
    const { event, melee, matches } = await spring(
      tablesWith(
        [LEFT],
        // The next one is not hers any more.
        [finished('m-1', '09:00', LYON), finished('m-2', '10:00', LYON), next('m-next', LYON)],
      ),
    );
    expect(melee).toMatchObject({
      registered: true,
      registrationId: null,
      poolName: 'Pool B',
      team: { id: LYON, name: 'Lyon Blades', position: 3 },
    });
    expect(event?.roles.isCompetitor).toBe(true);
    expect(matches).toBe(2);
  });

  it('does not flag it when she fought no bout of the team', async () => {
    const { event, melee, matches } = await spring(
      tablesWith([LEFT], [finished('m-pm', '15:00', LYON), next('m-next', LYON)]),
    );
    expect(melee).toMatchObject({ registered: false, team: null });
    expect(event?.roles.isCompetitor).toBe(false);
    expect(matches).toBe(0);
  });

  it('names the last team she fought for, when she left two', async () => {
    const { melee, matches } = await spring(
      tablesWith(
        [
          slot('s-a-paris', PARIS, { from: '12:00', to: '16:00', position: null }),
          slot('s-b-lyon', LYON, { to: '12:00' }),
        ],
        [finished('m-a-pm', '15:00', PARIS), finished('m-z-am', '09:00', LYON)],
      ),
    );
    expect(melee?.team).toEqual({ id: PARIS, name: 'Paris Sabres', position: null });
    expect(matches).toBe(2);
  });

  it('keeps the team she is on now, and counts what she fought for both', async () => {
    const { melee, matches } = await spring(
      tablesWith(
        [LEFT, slot('s-paris', PARIS, { from: '12:00', position: 1 })],
        [
          finished('m-lyon', '09:00', LYON, PARIS),
          finished('m-paris', '15:00', LYON, PARIS),
          next('m-next', PARIS, LYON),
        ],
      ),
    );
    expect(melee?.team).toEqual({ id: PARIS, name: 'Paris Sabres', position: 1 });
    // Each Lyon-Paris bout once.
    expect(matches).toBe(3);
  });

  it('neither shows nor counts one hidden from her (ruling 164); a member of the club sees it', async () => {
    const tables = tablesWith(
      [slot('s-secret', LYON, { to: '12:00', tournamentId: 't-secret' })],
      [finished('m-1', '09:00', LYON)],
    );
    const hidden = await spring(tables);
    expect(hidden.event?.tournaments.map((t) => t.id)).not.toContain('t-secret');
    expect(hidden.matches).toBe(0);

    const seen = await spring({
      ...tables,
      ...{ organization_members: clubMember()['organization_members']! },
    });
    expect(seen.event?.tournaments.find((t) => t.id === 't-secret')?.team?.name).toBe(
      'Lyon Blades',
    );
    expect(seen.matches).toBe(1);
  });
});

describe('/me/events counts a live member’s bouts', () => {
  const ON = slot('s-on', LYON, { from: '08:00' });

  it('a finished bout when she fought it, any other bout always', async () => {
    const { db, melee, matches } = await spring(
      tablesWith(
        [ON],
        [
          finished('m-before', '07:30', LYON),
          finished('m-roster', '09:00', LYON),
          finished('m-fought', '10:00', LYON),
          finished('m-teammate', '11:00', LYON),
          next('m-next', OTHER, LYON),
          { ...next('m-running', LYON), status: 'running' },
        ],
        {
          match_lineups: {
            rows: [
              {
                id: 'l-1',
                match_id: 'm-fought',
                team_id: LYON,
                team_slot_id: 's-on',
                voided: false,
              },
              {
                id: 'l-2',
                match_id: 'm-teammate',
                team_id: LYON,
                team_slot_id: 's-y',
                voided: false,
              },
            ],
          },
        },
      ),
    );
    expect(melee?.team).toEqual({ id: LYON, name: 'Lyon Blades', position: 3 });
    expect(matches).toBe(4);
    expect(selectsFor(db.from, 'matches')).toContain(
      'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id',
    );
    expect(filtersFor(db.from, 'matches', 'or').at(-1)).toEqual([
      `red_team_id.in.(${LYON}),blue_team_id.in.(${LYON})`,
    ]);
  });

  it('every bout of her own Registration, finished or not', async () => {
    const tables = tablesWith(
      [],
      [
        { ...finished('m-1', '09:00', LYON), red_team_id: null, red_registration_id: 'r-sabre' },
        { ...next('m-2', LYON), red_team_id: null, red_registration_id: 'r-sabre' },
      ],
    );
    const { matches } = await spring({ ...tables, registrations: baseTables()['registrations']! });
    expect(matches).toBe(2);
  });
});

describe('/me/events fails when a read of who fought fails (ruling 1138)', () => {
  it.each(['match_lineups', 'exchanges'])('fails the list when %s is not read', async (table) => {
    const tables = tablesWith([LEFT], [finished('m-1', '09:00', LYON)], {
      [table]: { data: null, error: { message: 'boom' } },
    });
    await expect(spring(tables)).rejects.toThrow('My events: team seats and bouts not read: boom');
  });
});

describe('readMySeats', () => {
  it('says which seats are live, and how many finished bouts each Tournament holds', async () => {
    const db = mockSupabase({
      team_slots: {
        rows: [
          LEFT,
          slot('s-on', PARIS, { tournamentId: 't-two', position: null }),
          slot('s-gone', 'team-y', { to: '12:00', tournamentId: 't-three' }),
        ],
      },
      matches: { rows: [finished('m-1', '09:00', LYON), finished('m-2', '10:00', LYON)] },
      match_lineups: { rows: [] },
      exchanges: { rows: [] },
      pool_members: { rows: [{ team_id: LYON, pools: { name: 'Pool B' } }] },
    });
    expect(await readMySeats(db.service as never, ['p-pub'])).toEqual([
      {
        tournamentId: 't-two',
        teamId: PARIS,
        teamName: 'Paris Sabres',
        position: null,
        poolName: null,
        poolTier: null,
        live: true,
        fought: 0,
      },
      {
        tournamentId: 't-team',
        teamId: LYON,
        teamName: 'Lyon Blades',
        position: 3,
        poolName: 'Pool B',
        poolTier: null,
        live: false,
        fought: 2,
      },
    ]);
    expect(filtersFor(db.from, 'pool_members', 'in')).toEqual([['team_id', [PARIS, LYON]]]);
  });

  it('reads no Pool when she holds no seat and fought no bout', async () => {
    const db = mockSupabase({ team_slots: { rows: [] } });
    expect(await readMySeats(db.service as never, ['p-pub'])).toEqual([]);
    expect(selectsFor(db.from, 'pool_members')).toEqual([]);
  });
});
