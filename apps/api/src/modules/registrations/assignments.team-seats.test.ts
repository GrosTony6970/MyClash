/**
 * A Person on a team in the delete report and in the force delete (slice 1c-2a call 13, ruling
 * 1107). The story: Anna holds seat 2 of Lyon Blades (Team Open), as its captain, and is a Reserve
 * of Rome (Team Sabre). Lyon has fought. She is also a Fighter of the Longsword Open.
 *
 * Team bouts never enter `matchesAsFighter`: a force delete deletes every bout listed there, and
 * Lyon's bouts must survive Anna's delete. A running team bout blocks; a completed one does not.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { LOST, lostOf } from '../../common/testing/failing-call';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { AssignmentsService } from './assignments.service';

// A bout keeps the label its read gave it: its name is `assignments.bout-names.test.ts`'s.
vi.mock('../matches/match-summaries', () => ({ matchSummaries: async () => new Map() }));

const EVENT = 'event-1';
const ANNA = 'person-anna';
const LYON = 'team-lyon';
const ROME = 'team-rome';
const PARIS = 'team-paris';
const TEAM_OPEN = 't-team-open';
const TEAM_SABRE = 't-team-sabre';
const LONGSWORD = 't-longsword';

const SLOTS_SELECT =
  'team_id, tournament_id, position, is_captain, retired_at, teams(name, tournaments(name, event_id))';
const BOUTS_SELECT = 'id, match_number_label, status, red_team_id, blue_team_id';

const slot = (over: Record<string, unknown>) => ({
  person_id: ANNA,
  position: null,
  is_captain: false,
  retired_at: null,
  ...over,
});
const LYON_SEAT = slot({
  team_id: LYON,
  tournament_id: TEAM_OPEN,
  position: 2,
  is_captain: true,
  teams: { name: 'Lyon Blades', tournaments: { name: 'Team Open', event_id: EVENT } },
});
const ROME_RESERVE = slot({
  team_id: ROME,
  tournament_id: TEAM_SABRE,
  teams: [{ name: 'Rome', tournaments: [{ name: 'Team Sabre', event_id: EVENT }] }],
});
/** A row she left (a line-up of slice 2): no seat now, but it goes with her. */
const RETIRED = slot({
  team_id: PARIS,
  tournament_id: TEAM_OPEN,
  position: 1,
  retired_at: '2026-11-01T10:00:00Z',
  teams: { name: 'Paris Steel', tournaments: { name: 'Team Open', event_id: EVENT } },
});
const SLOTS = [LYON_SEAT, ROME_RESERVE, RETIRED];

const bout = (id: string, status: string, red: string, blue = 'team-other') => ({
  id,
  match_number_label: `TO-P1-M0${id.slice(-1)}`,
  status,
  red_team_id: red,
  blue_team_id: blue,
});
const COMPLETED = bout('m-lyon-1', 'completed', LYON);
const SCHEDULED = bout('m-lyon-2', 'scheduled', 'team-other', LYON);
const RUNNING = bout('m-lyon-3', 'running', 'team-other', LYON);

const LONGSWORD_REG = {
  id: 'reg-1',
  person_id: ANNA,
  tournament_id: LONGSWORD,
  tournaments: { id: LONGSWORD, name: 'Longsword Open', event_id: EVENT },
};

interface Seeds {
  bouts?: unknown[];
  slots?: Record<string, unknown>[];
  registrations?: TableSeed;
  persons?: TableSeed;
  /** What `release_person_team_rows` answers; a `returns void` answers no data. */
  release?: ChainResult;
}

function setup(options: Seeds = {}) {
  /** The tables written before the team rows are released. */
  let writtenBefore: string[] | undefined;
  const supabase = mockSupabase(
    {
      registrations: options.registrations ?? { data: [], error: null },
      pool_members: { data: [], error: null },
      bracket_slots: { data: [], error: null },
      vw_tournament_query_matches: { data: [], error: null },
      // No Global Person: no referee duty, and the board lock is another file's.
      persons: options.persons ?? { data: { global_person_id: null }, error: null },
      referee_assignments: { rows: [] },
      // No forfeit names her (`registration-forfeits.ts`, ruling 1051).
      match_forfeits: { rows: [] },
      team_slots: { rows: options.slots ?? SLOTS },
      matches: { rows: (options.bouts ?? [COMPLETED, SCHEDULED]) as Record<string, unknown>[] },
    },
    {
      release_person_team_rows: () => {
        writtenBefore = supabase.writes.map((write) => write.table);
        return options.release ?? { data: null, error: null };
      },
    },
  );
  const service = new AssignmentsService(supabase as never, { refreshPools: vi.fn() } as never);
  return { supabase, service, writtenBefore: () => writtenBefore };
}

const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (e: unknown) => e,
  );
const refusalOf = async (work: Promise<unknown>) => {
  const error = await failureOf(work);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
};

describe("the delete report's team part", () => {
  it('lists her seat and her Reserve place in the Event, live rows only', async () => {
    const { supabase, service } = setup();

    const report = await service.getEventAssignments(EVENT, ANNA);

    expect(report.teamSeats).toEqual([
      {
        teamName: 'Lyon Blades',
        tournamentId: TEAM_OPEN,
        tournamentName: 'Team Open',
        position: 2,
        captain: true,
      },
      {
        teamName: 'Rome',
        tournamentId: TEAM_SABRE,
        tournamentName: 'Team Sabre',
        position: null,
        captain: false,
      },
    ]);
    expect(selectsFor(supabase.from, 'team_slots')).toEqual([SLOTS_SELECT]);
    expect(filtersFor(supabase.from, 'team_slots', 'eq')).toEqual([['person_id', ANNA]]);
    // A completed Lyon bout does not block (ruling 1107), and no team bout is hers as a Fighter.
    expect(report.blockingMatches).toEqual([]);
    expect(report.hasBlockingMatch).toBe(false);
    expect(report.matchesAsFighter).toEqual([]);
    expect(selectsFor(supabase.from, 'matches')).toEqual([BOUTS_SELECT]);
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual([
      [`red_team_id.in.(${LYON},${ROME}),blue_team_id.in.(${LYON},${ROME})`],
    ]);
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual([['status', ['running', 'paused']]]);
  });

  it('names no seat of another Event', async () => {
    const elsewhere = slot({
      team_id: 'team-x',
      tournament_id: 't-x',
      position: 1,
      teams: { name: 'Secret', tournaments: { name: 'Hidden Cup', event_id: 'event-2' } },
    });
    const { supabase, service } = setup({ slots: [elsewhere] });

    const report = await service.getEventAssignments(EVENT, ANNA);

    expect(report.teamSeats).toEqual([]);
    expect(selectsFor(supabase.from, 'matches')).toEqual([]);
  });

  it('blocks while a Lyon bout runs or is paused, as a Fighter of the bout', async () => {
    for (const status of ['running', 'paused']) {
      const { service } = setup({ bouts: [COMPLETED, { ...RUNNING, status }] });

      const report = await service.getEventAssignments(EVENT, ANNA);

      expect(report.hasBlockingMatch, status).toBe(true);
      expect(report.blockingMatches).toEqual([
        { matchId: RUNNING.id, label: RUNNING.match_number_label, status, reason: 'fighter' },
      ]);
    }
  });

  // The per-Tournament withdrawal reads the report scoped to the Longsword Open.
  it('scoped to another Tournament, lists no seat and is not blocked by a running Lyon bout', async () => {
    const { supabase, service } = setup({ bouts: [RUNNING] });

    const report = await service.getEventAssignments(EVENT, ANNA, LONGSWORD);

    expect(report.teamSeats).toEqual([]);
    expect(report.hasBlockingMatch).toBe(false);
    expect(selectsFor(supabase.from, 'matches')).toEqual([]);
  });

  it('scoped to Team Open, lists the Lyon seat only, blocked by its running bout', async () => {
    const { service } = setup({ bouts: [RUNNING] });

    const report = await service.getEventAssignments(EVENT, ANNA, TEAM_OPEN);

    expect(report.teamSeats.map((seat) => seat.teamName)).toEqual(['Lyon Blades']);
    expect(report.blockingMatches.map((m) => m.matchId)).toEqual([RUNNING.id]);
  });
});

describe('force-deleting a Person on a team', () => {
  // Which rows go and which stay with no name is the function's (0298, ruling 1181):
  // `scripts/lib/team-roster-history-probe.mjs` proves it on Postgres.
  it('takes her off her teams in one call, then deletes her', async () => {
    const { supabase, service, writtenBefore } = setup();

    await service.forceDeletePersonInEvent(ANNA, EVENT);

    expect(supabase.rpc.mock.calls).toEqual([['release_person_team_rows', { p_person_id: ANNA }]]);
    expect(Object.keys(supabase.rpc.mock.calls[0]![1]!)).toEqual(
      lastFunctionParams('release_person_team_rows'),
    );
    // Her rows first: her Person delete would fail on the deferred key otherwise. No row of a team
    // is written here: a hit could name it.
    expect(writtenBefore()).toEqual([]);
    expect(supabase.writes.map((write) => `${write.op} ${write.table}`)).toEqual([
      'delete persons',
    ]);
    expect(scopedTo(writesTo(supabase, 'persons')[0], 'id')).toBe(ANNA);
  });

  it('answers the 400 database_refused when the database refuses the call, and deletes nothing', async () => {
    quietFailedCalls();
    const { supabase, service } = setup({
      release: { data: null, error: { code: '23503', message: 'team_slots_person_id_fkey' } },
    });

    const error = await failureOf(service.forceDeletePersonInEvent(ANNA, EVENT));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: 'The database refused this request.',
    });
    expect(supabase.writes).toEqual([]);
  });

  it('answers a fault in our words when the call is lost, and deletes nothing', async () => {
    quietFailedCalls();
    const { supabase, service } = setup({ release: LOST });

    const error = await failureOf(service.forceDeletePersonInEvent(ANNA, EVENT));

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(lostOf('the call of release_person_team_rows'));
    expect(supabase.writes).toEqual([]);
  });

  it("keeps Lyon's scheduled bout: no bout delete is sent", async () => {
    const { supabase, service } = setup({ bouts: [COMPLETED, SCHEDULED] });

    await service.forceDeletePersonInEvent(ANNA, EVENT);

    expect(writesTo(supabase, 'matches')).toEqual([]);
  });

  it('refuses while a Lyon bout runs, and deletes nothing', async () => {
    const { supabase, service } = setup({ bouts: [RUNNING] });

    const body = await refusalOf(service.forceDeletePersonInEvent(ANNA, EVENT));

    expect(body['blockingMatches']).toEqual([
      {
        matchId: RUNNING.id,
        label: RUNNING.match_number_label,
        status: 'running',
        reason: 'fighter',
      },
    ]);
    expect(supabase.writes).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  // THE RACE: a roster save names her again between the release and her Person delete.
  it('answers person_in_team when the Person delete fails at commit on the team key', async () => {
    const keyFailed: ChainResult = {
      data: null,
      error: {
        code: '23503',
        message:
          'insert or update on table "team_slots" violates foreign key constraint "team_slots_person_id_fkey"',
      },
    };
    const { service } = setup({
      // Read twice: has she refereed (1066), then her duties for the report.
      persons: [
        { data: { global_person_id: null }, error: null },
        { data: { global_person_id: null }, error: null },
        keyFailed,
      ],
    });

    const body = await refusalOf(service.forceDeletePersonInEvent(ANNA, EVENT));

    // The team she left (Paris) is not named (ruling 1195).
    expect(body).toEqual({
      reason: 'person_in_team',
      message: 'This Person is on a team. A force delete empties their seat.',
      params: {
        teams: [
          { team: 'Lyon Blades', tournament: 'Team Open' },
          { team: 'Rome', tournament: 'Team Sabre' },
        ],
      },
    });
  });
});

describe('withdrawing her from an individual Tournament', () => {
  it('goes through while a Lyon bout runs, and leaves her seats alone', async () => {
    const { supabase, service } = setup({
      bouts: [RUNNING],
      registrations: [
        { data: LONGSWORD_REG, error: null },
        { data: [LONGSWORD_REG], error: null },
      ],
    });

    await service.forceDeleteRegistration('reg-1');

    expect(supabase.writes.map((write) => `${write.op} ${write.table}`)).toEqual([
      'delete registrations',
    ]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
