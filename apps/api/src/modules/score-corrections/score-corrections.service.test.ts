/**
 * The doors of a score correction (ruling 2054): the head referee adds points to one side of a
 * Match, or takes some. The real service, the real over-Event guard and the real club-role check,
 * over one seeded database; the scorer is a double, whose own tests are
 * `scoring.service.score-corrections.test.ts`.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { OrganizationsService } from '../organizations/organizations.service';
import {
  BLUE,
  bout,
  PAD,
  RED,
  SCOREKEEPER,
  STRANGER,
  SUPER_ADMIN,
  TEAM_BLUE,
  TEAM_RED,
  THIRD,
} from '../protests/protests.fixtures';
import { ScoreCorrectionsService } from './score-corrections.service';

const TEAMS = {
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: TEAM_RED,
  blue_team_id: TEAM_BLUE,
};
const NEW = { id: 'c-new', recorded_at: '2026-12-30T10:00:01Z' };

function setup(
  over: Record<string, unknown> = {},
  { corrections, eventStatus = 'running' }: { corrections?: TableSeed; eventStatus?: string } = {},
) {
  const db = mockSupabase({
    matches: { rows: [bout('m1', over), bout('m2')] },
    match_score_corrections: corrections ?? { rows: [], returning: NEW },
    match_events: { rows: [] },
    phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1' }] },
    tournaments: { rows: [{ id: 'tournament-1', event_id: 'event-1' }] },
    events: { rows: [{ id: 'event-1', organization_id: 'org-1', status: eventStatus }] },
    platform_roles: { rows: [{ user_id: SUPER_ADMIN, role: 'super_admin' }] },
    organization_members: {
      rows: [{ organization_id: 'org-1', user_id: SCOREKEEPER, role: 'scorekeeper' }],
    },
  });
  const scoring = {
    assertNoRecordHolds: vi.fn().mockResolvedValue(undefined),
    assertScoreCorrectionLands: vi.fn().mockResolvedValue(undefined),
    recomputeCorrectedScore: vi.fn().mockResolvedValue({ redScore: 0, blueScore: 0 }),
  };
  const service = new ScoreCorrectionsService(
    db as never,
    new FrozenResultsGuard(db as never, {} as never),
    new OrganizationsService(db as never),
    scoring as never,
  );
  return { db, scoring, service };
}

const dto = (over: Record<string, unknown> = {}) => ({
  clientUuid: 'c-uuid-1',
  sequence: 7,
  registrationId: RED,
  points: 2,
  occurredAt: '2026-12-30T10:00:00Z',
  ...over,
});
const saved = (over: Record<string, unknown> = {}) => ({
  id: 'c-1',
  client_uuid: 'c-uuid-1',
  match_id: 'm1',
  tournament_id: 'tournament-1',
  registration_id: RED,
  points: 2,
  voided: false,
  recorded_at: '2026-12-30T10:00:01Z',
  ...over,
});
const HELD = new ConflictException({ message: 'held', code: 'match_held_by_forfeit' });
const LATER = new ConflictException({ message: 'later', code: 'correction_later_bout_fought' });

describe('a new score correction', () => {
  it('is saved on its side, in the open round, then scored', async () => {
    const { db, scoring, service } = setup();
    await expect(service.create('m1', dto(), PAD)).resolves.toMatchObject(NEW);
    expect(writesTo(db, 'match_score_corrections')).toEqual([
      expect.objectContaining({
        op: 'insert',
        row: {
          client_uuid: 'c-uuid-1',
          match_id: 'm1',
          tournament_id: 'tournament-1',
          registration_id: RED,
          team_id: null,
          points: 2,
          sequence: 7,
          round_number: 2,
          clock_time_ms: null,
          occurred_at: '2026-12-30T10:00:00Z',
          by_user_id: null,
          staff_account_id: 'staff-1',
          voided: false,
        },
      }),
    ]);
    expect(scoring.recomputeCorrectedScore).toHaveBeenCalledWith('m1', undefined);
  });

  it('of a team Match names the team', async () => {
    const { db, service } = setup(TEAMS);
    await service.create('m1', dto({ registrationId: undefined, teamId: TEAM_BLUE }), PAD);
    expect(writesTo(db, 'match_score_corrections')[0]?.row).toMatchObject({
      registration_id: null,
      team_id: TEAM_BLUE,
    });
  });

  it('asks whether it lands with its points on its side, and a no leaves nothing behind', async () => {
    const { db, scoring, service } = setup();
    scoring.assertScoreCorrectionLands.mockRejectedValue(LATER);
    await expect(service.create('m1', dto({ points: -3 }), PAD)).rejects.toBe(LATER);
    const [matchId, change] = scoring.assertScoreCorrectionLands.mock.calls[0]!;
    expect(matchId).toBe('m1');
    expect(change.addScoreRows).toEqual([
      expect.objectContaining({ registration_id: RED, score_delta: -3, round_number: 2 }),
    ]);
    expect(db.writes).toEqual([]);
    expect(scoring.recomputeCorrectedScore).not.toHaveBeenCalled();
  });

  it.each([
    ['is not started', { status: 'scheduled' }, 409, 'bout_not_started'],
    ['waits for its next round', { awaiting_round_advance: true }, 400, 'round_awaits_advance'],
    ['is locked', { locked_at: '2026-12-30T09:00:00Z' }, 400, 'match_locked'],
    ['waits for a Fighter', { blue_registration_id: null }, 409, undefined],
  ])('is refused on a Match that %s', async (_, over, status, code) => {
    const { db, service } = setup(over);
    const refused = await service.create('m1', dto(), PAD).catch((error: unknown) => error);
    expect((refused as { getStatus(): number }).getStatus()).toBe(status);
    if (code) expect(refused).toMatchObject({ response: { code } });
    expect(db.writes).toEqual([]);
  });

  it('is refused while a forfeit or a decision holds the Match', async () => {
    const { db, scoring, service } = setup();
    scoring.assertNoRecordHolds.mockRejectedValue(HELD);
    await expect(service.create('m1', dto(), PAD)).rejects.toBe(HELD);
    expect(db.writes).toEqual([]);
  });

  it('is refused for a Fighter of another Match, a caller with no role, and an over Event', async () => {
    await expect(
      setup().service.create('m1', dto({ registrationId: THIRD }), PAD),
    ).rejects.toMatchObject({ status: 400, response: { code: 'not_a_side' } });
    await expect(
      setup().service.create('m1', dto(), { userId: STRANGER } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      setup({}, { eventStatus: 'completed' }).service.create('m1', dto(), PAD),
    ).rejects.toMatchObject({ response: { code: 'event_results_frozen' } });
  });
});

describe('a score correction sent again', () => {
  it('is answered with its saved row, whatever would refuse a new one, and scored again', async () => {
    // The first send was saved; the Match was locked, and a decision taken, before the answer came.
    const { db, scoring, service } = setup(
      { locked_at: '2026-12-30T10:05:00Z' },
      { corrections: { rows: [saved()] } },
    );
    scoring.assertNoRecordHolds.mockRejectedValue(HELD);
    await expect(service.create('m1', dto(), PAD)).resolves.toEqual(saved());
    expect(db.writes).toEqual([]);
    expect(scoring.recomputeCorrectedScore).toHaveBeenCalledTimes(1);
  });

  it('under the id of an entry of another Match is refused', async () => {
    const { service } = setup({}, { corrections: { rows: [saved({ match_id: 'm2' })] } });
    await expect(service.create('m1', dto(), PAD)).rejects.toMatchObject({
      status: 400,
      response: { code: 'entry_id_taken' },
    });
  });

  it('is a 400 the pad cures when its number is taken by another entry', async () => {
    const taken = { data: null, error: { code: '23505', message: 'x' } };
    const none = { data: null, error: null };
    const { service } = setup({}, { corrections: [none, taken, none] });
    await expect(service.create('m1', dto(), PAD)).rejects.toMatchObject({ status: 400 });
  });
});

describe('the undo of a score correction', () => {
  it('asks first, voids it, and scores the Match again', async () => {
    const { db, scoring, service } = setup({}, { corrections: { rows: [saved()] } });
    await service.void('c-1', PAD);
    expect(scoring.assertScoreCorrectionLands).toHaveBeenCalledWith('m1', {
      dropScoreRowIds: ['c-1'],
    });
    expect(writesTo(db, 'match_score_corrections')[0]).toMatchObject({
      op: 'update',
    });
    // No reason is kept: the public reads the table.
    expect(writesTo(db, 'match_score_corrections')[0]?.row).toEqual({ voided: true });
    expect(scoring.recomputeCorrectedScore).toHaveBeenCalledWith('m1');
  });

  it('a no leaves it standing', async () => {
    const { db, scoring, service } = setup({}, { corrections: { rows: [saved()] } });
    scoring.assertScoreCorrectionLands.mockRejectedValue(LATER);
    await expect(service.void('c-1', PAD)).rejects.toBe(LATER);
    expect(db.writes).toEqual([]);
  });

  it('answers a void that landed though its score could not be read again', async () => {
    const { scoring, service } = setup({}, { corrections: { rows: [saved()] } });
    scoring.recomputeCorrectedScore.mockRejectedValue(new Error('down'));
    await expect(service.void('c-1', PAD)).resolves.toBeDefined();
  });

  it('is a 404 for one that is not there, a 400 for one voided already', async () => {
    const { service } = setup({}, { corrections: { rows: [saved({ voided: true })] } });
    await expect(service.void('nope', PAD)).rejects.toMatchObject({
      status: 404,
      response: { code: 'score_correction_not_found' },
    });
    await expect(service.void('c-1', PAD)).rejects.toMatchObject({
      status: 400,
      response: { code: 'already_voided' },
    });
  });
});

it('both sides of a Match may be corrected, by the club’s scorekeeper too', async () => {
  const { db, service } = setup();
  await service.create('m1', dto({ registrationId: BLUE }), { userId: SCOREKEEPER } as never);
  expect(writesTo(db, 'match_score_corrections')[0]?.row).toMatchObject({
    registration_id: BLUE,
    by_user_id: SCOREKEEPER,
  });
});

it('the public list names its columns, and never the account that recorded one', async () => {
  const { db, service } = setup({}, { corrections: { rows: [saved()] } });
  await service.list('m1');
  expect(selectsFor(db.from, 'match_score_corrections')).toEqual([
    'id, client_uuid, match_id, tournament_id, registration_id, team_id, points, sequence, ' +
      'round_number, clock_time_ms, occurred_at, recorded_at, voided',
  ]);
});
