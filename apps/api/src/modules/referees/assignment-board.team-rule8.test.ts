/**
 * Referee rule 8 by member (CLAUDE.md hard rule 8; ADR-016 2026-11-13; ruling 1106): every named
 * member of a team fights the whole team Match, a Slot holder or a Reserve, in a Pool and in the
 * bracket. Asked through every door that judges a referee: the board write (`applyManual`), the
 * per-bout crew (`judgeWrite`) and the auto-assign engine (`preview`).
 *
 * Only the board's row read is stubbed (its team map included; the map's own read is pinned in
 * `assignment-board.team-pool.test.ts`): the commitments, the targets and the checker are real.
 *
 * Team Longsword, Pool 1 (piste 1): Lyon v Paris 10:00, Paris v Rome 10:10, Lyon v Rome 10:20.
 * Lyon are Anna on a Slot and Chloé the Reserve. Open Longsword: Pool A at 10:00 and Pool B at
 * 10:10 (piste 2). The team bracket: Lyon v Paris at 14:00, its Final at 16:00; the open bracket
 * has bouts at 14:00 and 15:00. Every bout is five minutes.
 */
import { ConflictException } from '@nestjs/common';
import type { AssignmentResult } from '@myclash/rulesets/scheduling';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import {
  AssignmentBoardService,
  type AssignmentBoardPool,
  type ManualAssignmentDto,
  type RefereeWrite,
} from './assignment-board.service';
import { HARD_CODED_DEFAULT_SLOTS } from './staffing.service';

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

const teamBout = (id: string, start: string, red: string | null, blue: string | null): Bout => ({
  id,
  scheduledAt: at(start),
  durationMinutes: 5,
  liceId: 'lice-1',
  redRegistrationId: null,
  blueRegistrationId: null,
  redTeamId: red,
  blueTeamId: blue,
});

const openBout = (id: string, start: string, red: string, blue: string): Bout => ({
  id,
  scheduledAt: at(start),
  durationMinutes: 5,
  liceId: 'lice-2',
  redRegistrationId: red,
  blueRegistrationId: blue,
  redTeamId: null,
  blueTeamId: null,
});

const teamSeat = (id: string) => ({
  sideId: id,
  kind: 'team' as const,
  registrationId: null,
  personId: null,
  personName: id,
  clubLabel: null,
  colour: null,
  logoUrl: null,
});

const unit = (
  id: string,
  tournament: 'team' | 'open',
  matches: Bout[],
  over: Partial<AssignmentBoardPool> = {},
): AssignmentBoardPool => ({
  id,
  name: id,
  tournamentId: `t-${tournament}`,
  tournamentName: tournament === 'team' ? 'Team Longsword' : 'Open Longsword',
  liceId: matches[0]?.liceId ?? null,
  scheduledStart: matches[0]?.scheduledAt ?? null,
  scheduledEnd: null,
  kind: 'pool',
  members: [],
  matches,
  roleSlots: [],
  ...over,
});

const bracket = (id: string, tournament: 'team' | 'open', b: Bout) =>
  unit(`match-${id}`, tournament, [b], { kind: 'bracket', matchIds: [b.id] });

const TEAM_POOL = unit(
  'pool-team',
  'team',
  [
    teamBout('tm-1', '10:00', 'team-lyon', 'team-paris'),
    teamBout('tm-2', '10:10', 'team-paris', 'team-rome'),
    teamBout('tm-3', '10:20', 'team-lyon', 'team-rome'),
  ],
  { members: [teamSeat('team-lyon'), teamSeat('team-paris'), teamSeat('team-rome')] },
);
const OPEN_A = unit('pool-a', 'open', [openBout('m-a1', '10:00', 'reg-x', 'reg-y')]);
const OPEN_B = unit('pool-b', 'open', [openBout('m-b1', '10:10', 'reg-z', 'reg-w')]);
const OPEN_C = unit('pool-c', 'open', [openBout('m-c1', '12:00', 'reg-x', 'reg-z')]);
const TEAM_QF = bracket('tb-1', 'team', {
  ...teamBout('tb-1', '14:00', 'team-lyon', 'team-paris'),
  status: 'scheduled',
  winnerRegistrationId: null,
  winnerTeamId: null,
});
const TEAM_FINAL = bracket('tb-2', 'team', {
  ...teamBout('tb-2', '16:00', null, null),
  status: 'scheduled',
  winnerRegistrationId: null,
  winnerTeamId: null,
});
const OPEN_R1 = bracket('ob-1', 'open', openBout('ob-1', '14:00', 'reg-x', 'reg-y'));
const OPEN_R2 = bracket('ob-2', 'open', openBout('ob-2', '15:00', 'reg-z', 'reg-w'));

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

const ROWS = {
  eventId: 'event-1',
  eventTimezone: 'UTC',
  declaredAvailability: new Map(),
  ruleSettings: RULES,
  tournaments: [],
  phases: [],
  pools: [TEAM_POOL, OPEN_A, OPEN_B, TEAM_QF, TEAM_FINAL, OPEN_R1, OPEN_R2],
  candidates: [candidate('anna'), candidate('chloe'), candidate('ref')],
  assignments: [] as unknown[],
  fighterRegistrationIdsByPerson: new Map([
    ['xavier', ['reg-x']],
    ['yann', ['reg-y']],
    ['zoe', ['reg-z']],
    ['will', ['reg-w']],
  ]),
  // Lyon: Anna on a Slot, Chloé the Reserve (ruling 1106).
  personIdsByTeam: new Map([
    ['team-lyon', ['anna', 'chloe']],
    ['team-paris', ['dan']],
    ['team-rome', ['rita']],
  ]),
  slotConfigByTournament: new Map([
    ['t-team', SLOTS],
    ['t-open', SLOTS],
  ]),
  locked: false,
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

const reason = (code: string, id: string) =>
  expect.objectContaining({ code, against: expect.objectContaining({ id }) });

describe('referee rule 8 by member: a team side', () => {
  let service: AssignmentBoardService;
  let db: ReturnType<typeof mockSupabase>;
  const rows = (over: Partial<typeof ROWS> = {}) =>
    vi
      .spyOn(service as unknown as Private, 'loadBoardRows')
      .mockResolvedValue({ ...ROWS, ...over });

  beforeEach(() => {
    db = mockSupabase(
      {
        workshops: { rows: [] },
        referee_assignments: { rows: [] },
        // The Pool bars (call 19): none here.
        events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
        event_programme_blocks: { rows: [] },
      },
      { write_referee_role: () => ({ data: 'done', error: null }) },
    );
    service = new AssignmentBoardService(db as never, {} as never, {} as never);
    rows();
  });

  const crew = (personId: string, matchIds: string[], confirm = true) =>
    service.judgeWrite('event-1', {
      personId,
      role: 'arbitre_declarant',
      confirm,
      matchIds,
    } satisfies RefereeWrite);
  const assign = (personId: string, poolId: string, confirm = false) =>
    service.applyManual('event-1', {
      poolId,
      role: 'arbitre_declarant',
      personId,
      confirm,
    } satisfies ManualAssignmentDto);

  describe('the per-bout crew', () => {
    it("refuses a Slot holder on a Pool bout elsewhere during her team's bout: fights_overlap", async () => {
      await expect(refused(crew('anna', ['m-a1']))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('fights_overlap', 'tm-1')],
      });
    });

    it('refuses the Reserve likewise: a Reserve fights the whole team Match', async () => {
      await expect(refused(crew('chloe', ['m-a1']))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('fights_overlap', 'tm-1')],
      });
    });

    it("refuses her on a bracket bout elsewhere during her team's bracket bout", async () => {
      await expect(refused(crew('anna', ['ob-1']))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('fights_overlap', 'tb-1')],
      });
    });

    it("refuses her on her own team's bout, Pool and bracket: own_match, confirm or not", async () => {
      await expect(refused(crew('anna', ['tm-1']))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('own_match', 'tm-1')],
      });
      // A bracket bout is in no group, so her team's bracket span is told too, as for a Fighter.
      await expect(refused(crew('chloe', ['tb-1']))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('own_match', 'tb-1'), reason('own_pool_span', 'elim:t-team')],
      });
    });

    it('lets a referee of no team through on the same bout', async () => {
      await expect(crew('ref', ['m-a1'], false)).resolves.toEqual({
        stored: [],
        matchIds: ['m-a1'],
        skippedMatchIds: [],
      });
    });
  });

  describe('the board write', () => {
    it("refuses a Slot holder as crew of a Pool running during her team's bout: 409", async () => {
      await expect(refused(assign('anna', 'pool-a'))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('fights_overlap', 'tm-1')],
      });
    });

    it("refuses her on a bracket bout during her team's: 409", async () => {
      await expect(refused(assign('chloe', 'match-ob-1'))).resolves.toMatchObject({
        code: 'referee_impossible',
        reasons: [reason('fights_overlap', 'tb-1')],
      });
    });

    it("asks to confirm her as crew of her team's Pool: own_pool, as for a Fighter", async () => {
      for (const person of ['anna', 'chloe']) {
        await expect(refused(assign(person, 'pool-team'))).resolves.toMatchObject({
          code: 'referee_needs_confirmation',
          reasons: [reason('own_pool', 'pool-team')],
        });
      }
    });

    it("confirmed, she is written on the bouts her team does not fight, never on her team's", async () => {
      for (const person of ['anna', 'chloe']) {
        db.rpc.mockClear();
        vi.spyOn(service, 'getBoard').mockResolvedValue({} as never);
        await assign(person, 'pool-team', true);
        expect(db.rpc.mock.calls.map(([, args]) => args!['p_match_ids'])).toEqual([['tm-2']]);
      }
    });

    it("asks to confirm her on a Pool inside her team's Pool, between its bouts: own_pool_span", async () => {
      await expect(refused(assign('anna', 'pool-b'))).resolves.toMatchObject({
        code: 'referee_needs_confirmation',
        reasons: [reason('own_pool_span', 'pool-team')],
      });
    });
  });

  describe('the bracket, until the team is out', () => {
    it('asks to confirm her while her team is still in the bracket', async () => {
      await expect(refused(crew('anna', ['ob-2'], false))).resolves.toMatchObject({
        code: 'referee_needs_confirmation',
        reasons: [reason('own_pool_span', 'elim:t-team')],
      });
    });

    it('frees her after the bout her team lost', async () => {
      const lost = bracket('tb-1', 'team', {
        ...TEAM_QF.matches[0]!,
        status: 'completed',
        winnerTeamId: 'team-paris',
      });
      rows({ pools: [TEAM_POOL, OPEN_A, OPEN_B, lost, TEAM_FINAL, OPEN_R1, OPEN_R2] });
      await expect(crew('anna', ['ob-2'], false)).resolves.toEqual({
        stored: [],
        matchIds: ['ob-2'],
        skippedMatchIds: [],
      });
    });
  });

  describe('the auto-assign engine', () => {
    const picks = (result: AssignmentResult) =>
      result.assignments.map((a) => `${a.poolId}:${a.personId}`);

    it("never proposes a member during her team's bout, and does where she is free", async () => {
      rows({
        // The Discouraged span off: only the Impossible bout keeps her off Pool A.
        ruleSettings: { ...RULES, enableOwnPoolSpanRule: false },
        pools: [TEAM_POOL, OPEN_A, OPEN_C],
        candidates: [candidate('anna')],
        slotConfigByTournament: new Map([
          ['t-team', { ...SLOTS, pool: [HARD_CODED_DEFAULT_SLOTS[0]!] }],
          ['t-open', { ...SLOTS, pool: [HARD_CODED_DEFAULT_SLOTS[0]!] }],
        ]),
      });
      const proposed = picks(await service.preview('event-1'));
      expect(proposed).not.toContain('pool-a:anna');
      expect(proposed).toContain('pool-c:anna');
    });
  });
});
