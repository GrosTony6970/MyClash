/**
 * Referee rule 8 never reads who is on the piste (CLAUDE.md hard rule 8; ADR-016; ruling 1106; plan
 * 2a call 21). Every named member of a team, Slot holder or Reserve, fights the whole team Match,
 * whoever a line-up put on. A member who left is not busy for the team's later Match, whatever the
 * line-ups of her earlier bouts say. A row with no Person names nobody.
 *
 * The board's team map comes from the real roster read and the real map (`teamRostersOf`,
 * `teamFightersOf`), over a database double whose `match_lineups` names only the members a pad put
 * on. The board's other rows are stubbed; the commitments and the checker are real.
 *
 * Team Longsword, Pool 1 (piste 1): Lyon v Paris at 10:00, Lyon v Rome at 10:20. Lyon: Anna on
 * Slot 1, David on Slot 2 since Ben left it at 10:10, Chloé the Reserve, never put on. A force
 * delete took a member's name off Slot 3's old row, and Slot 3 is now a number with no name. Open
 * Longsword: a bout at 10:00 and one at 10:20 (piste 2). Every bout is five minutes.
 */
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, queriedTables } from '../../common/testing/supabase-chain';
import { teamRostersOf } from '../teams/team-roster-read';
import {
  AssignmentBoardService,
  type AssignmentBoardPool,
  type RefereeWrite,
} from './assignment-board.service';
import { HARD_CODED_DEFAULT_SLOTS } from './staffing.service';
import { teamFightersOf } from './team-fighters';

const RULES = {
  enableOwnPoolRule: true,
  enableOwnPoolSpanRule: true,
  enableTwoRolesRule: true,
  workshopConflictWarning: true,
  enforceRefereeNoBackToBack: false,
  refereeRestMinSlots: 0,
  maxBoutsPerDay: 0,
  ratingBasedOrdering: true,
  workloadBalance: true,
  enableCapacityRule: false,
};

type Bout = AssignmentBoardPool['matches'][number];

const at = (hhmm: string) => `2026-05-21T${hhmm}:00.000Z`;

const bout = (id: string, start: string, sides: Partial<Bout>, liceId: string): Bout => ({
  id,
  scheduledAt: at(start),
  durationMinutes: 5,
  liceId,
  redRegistrationId: null,
  blueRegistrationId: null,
  redTeamId: null,
  blueTeamId: null,
  ...sides,
});

const pool = (id: string, tournament: string, matches: Bout[]): AssignmentBoardPool => ({
  id,
  name: id,
  tournamentId: tournament,
  tournamentName: tournament,
  liceId: matches[0]?.liceId ?? null,
  scheduledStart: matches[0]?.scheduledAt ?? null,
  scheduledEnd: null,
  kind: 'pool',
  members: [],
  matches,
  roleSlots: [],
});

const TEAM_POOL = pool('pool-team', 't-team', [
  bout('tm-1', '10:00', { redTeamId: 'team-lyon', blueTeamId: 'team-paris' }, 'lice-1'),
  bout('tm-3', '10:20', { redTeamId: 'team-lyon', blueTeamId: 'team-rome' }, 'lice-1'),
]);
const OPEN_EARLY = pool('pool-a', 't-open', [
  bout('m-a1', '10:00', { redRegistrationId: 'reg-x', blueRegistrationId: 'reg-y' }, 'lice-2'),
]);
const OPEN_LATE = pool('pool-d', 't-open', [
  bout('m-d1', '10:20', { redRegistrationId: 'reg-x', blueRegistrationId: 'reg-y' }, 'lice-2'),
]);

/** A row of a team: `who` is the Person's given name, or null for a row with no Person. */
const slot = (
  id: string,
  position: number | null,
  who: string | null,
  retiredAt: string | null,
) => ({
  id,
  position,
  person_id: who && `p-${who}`,
  is_captain: false,
  retired_at: retiredAt,
  persons: who && {
    given_name: who,
    family_name: 'Test',
    global_person_id: `g-${who}`,
    hema_ratings_id: null,
    global_persons: null,
  },
});

const team = (id: string, team_slots: ReturnType<typeof slot>[]) => ({
  id,
  tournament_id: 't-team',
  name: id,
  slug: id,
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  team_slots,
});

const LYON = team('team-lyon', [
  slot('s-anna', 1, 'anna', null),
  slot('s-ben', 2, 'ben', at('10:10')),
  slot('s-david', 2, 'david', null),
  slot('s-chloe', null, 'chloe', null),
  // A force delete: the row stays for the hits and line-ups that name it, with no Person.
  slot('s-gone', 3, null, at('09:00')),
  // A number with no name: no Person on a live row.
  slot('s-empty', 3, null, null),
]);

/** Who a pad put on: Ben and the removed member in the first bout, Anna in both. Never Chloé. */
const lineup = (id: string, match: string, turn: number, position: number, row: string) => ({
  id,
  match_id: match,
  team_id: 'team-lyon',
  turn,
  position,
  team_slot_id: row,
  voided: false,
});
const LINEUPS = [
  lineup('l-1', 'tm-1', 1, 2, 's-ben'),
  lineup('l-2', 'tm-1', 2, 3, 's-gone'),
  lineup('l-3', 'tm-1', 3, 1, 's-anna'),
  lineup('l-4', 'tm-3', 1, 1, 's-anna'),
];

const candidate = (personId: string) => ({
  personId,
  userId: null,
  displayName: personId,
  clubLabel: null,
  qualifications: [{ role: 'arbitre_declarant', rating: 1 }],
});

const SLOTS = {
  pool: [...HARD_CODED_DEFAULT_SLOTS],
  bracket: [...HARD_CODED_DEFAULT_SLOTS],
  finals: [...HARD_CODED_DEFAULT_SLOTS],
};

type Private = { loadBoardRows: (eventId: string) => Promise<unknown> };

const refused = (call: Promise<unknown>) =>
  call.then(
    () => {
      throw new Error('expected a refusal');
    },
    (e: unknown) => {
      expect(e).toBeInstanceOf(ConflictException);
      return (e as ConflictException).getResponse();
    },
  );

describe('referee rule 8 reads the roster, never who a line-up put on', () => {
  let service: AssignmentBoardService;
  let database: ReturnType<typeof mockSupabase>;
  let board: ReturnType<typeof mockSupabase>;

  beforeEach(async () => {
    database = mockSupabase({
      teams: { rows: [LYON, team('team-paris', []), team('team-rome', [])] },
      match_lineups: { rows: LINEUPS },
    });
    const teamIds = ['team-lyon', 'team-paris', 'team-rome'];
    const { personIdsByTeam } = teamFightersOf(
      teamIds,
      await teamRostersOf(database.service as never, { teamIds }),
    );
    board = mockSupabase({
      workshops: { rows: [] },
      referee_assignments: { rows: [] },
      events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
      event_programme_blocks: { rows: [] },
    });
    service = new AssignmentBoardService(board as never, {} as never, {} as never);
    vi.spyOn(service as unknown as Private, 'loadBoardRows').mockResolvedValue({
      eventId: 'event-1',
      eventTimezone: 'UTC',
      declaredAvailability: new Map(),
      ruleSettings: RULES,
      tournaments: [],
      phases: [],
      pools: [TEAM_POOL, OPEN_EARLY, OPEN_LATE],
      candidates: ['g-anna', 'g-ben', 'g-chloe', 'g-david'].map(candidate),
      assignments: [],
      fighterRegistrationIdsByPerson: new Map(),
      personIdsByTeam,
      slotConfigByTournament: new Map([
        ['t-team', SLOTS],
        ['t-open', SLOTS],
      ]),
      locked: false,
    });
  });

  const crew = (personId: string, matchIds: string[]) =>
    service.judgeWrite('event-1', {
      personId,
      role: 'arbitre_declarant',
      confirm: false,
      matchIds,
    } satisfies RefereeWrite);

  it('reads no line-up', async () => {
    await crew('g-david', ['m-d1']).catch(() => undefined);
    // The roster, page after page: `teams` only.
    expect(new Set(queriedTables(database.service.from))).toEqual(new Set(['teams']));
    expect(queriedTables(board.service.from)).not.toContain('match_lineups');
  });

  it('a Reserve never put on the piste is Impossible during her team Match', async () => {
    await expect(refused(crew('g-chloe', ['m-a1']))).resolves.toMatchObject({
      code: 'referee_impossible',
      reasons: [
        expect.objectContaining({
          code: 'fights_overlap',
          against: expect.objectContaining({ id: 'tm-1' }),
        }),
      ],
    });
  });

  it("a member replaced between bouts is not busy for the team's later Match, though line-ups name him", async () => {
    await expect(crew('g-ben', ['m-d1'])).resolves.toEqual({
      stored: [],
      matchIds: ['m-d1'],
      skippedMatchIds: [],
    });
  });

  it('a row with no Person names nobody: a force-deleted member, and a number with no name', async () => {
    const [lyon] = await teamRostersOf(database.service as never, { teamIds: ['team-lyon'] });
    expect(lyon?.members.map((member) => member.teamSlotId)).toEqual([
      's-anna',
      's-david',
      's-chloe',
    ]);
    const { personIdsByTeam } = teamFightersOf(['team-lyon'], lyon ? [lyon] : []);
    expect(personIdsByTeam.get('team-lyon')).toEqual(['g-anna', 'g-david', 'g-chloe']);
  });
});
