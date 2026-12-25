import { describe, expect, it, vi } from 'vitest';
import { ANONYMOUS_USER_ID } from '../../common/auth/request-user';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { ScheduleGridService } from './schedule-grid.service';

// The lengths and the sheet make reads of their own; what they answer is not this file's concern.
vi.mock('./match-lengths', () => ({
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));
vi.mock('../programme/programme-sheet', () => ({
  readProgrammeSheet: vi.fn(() => Promise.resolve({ minRestMinutes: 10, tournaments: [] })),
}));

/**
 * The schedule grid of an Event with Team Longsword (Lyon Blades v Paris Fers) and a bracket
 * placeholder of Open Longsword whose sides are not known yet. Each card keys its sides by side
 * key: a team id for a team bout, null for a side not known (it was `''`, ADR-022).
 */
const bout = (id: string, phase: string, sides: Record<string, string | null>) => ({
  id,
  match_number_label: `${id}-label`,
  status: 'scheduled',
  lice_id: null,
  scheduled_at: null,
  phase_id: phase,
  pool_id: null,
  bracket_slot_id: null,
  swiss_round_id: null,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  winner_registration_id: null,
  winner_team_id: null,
  end_reason: null,
  planned_duration_override_minutes: null,
  pinned: true,
  ...sides,
});

const SELECT =
  'id, match_number_label, status, lice_id, scheduled_at, started_at, ended_at, phase_id, pool_id, bracket_slot_id, swiss_round_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, winner_team_id, end_reason, planned_duration_override_minutes, pinned';

function boardOf(matches: Array<Record<string, unknown>>) {
  return mockSupabase({
    events: {
      rows: [{ id: 'e1', status: 'published', organization_id: 'club', event_kind: 'standard' }],
    },
    tournaments: {
      rows: [
        { id: 't-team', event_id: 'e1', name: 'Team Longsword', slug: 'team', status: 'published' },
        { id: 't-open', event_id: 'e1', name: 'Open', slug: 'open', status: 'published' },
      ],
    },
    phases: {
      rows: [
        { id: 'ph-team', type: 'pool', tournament_id: 't-team', config_json: null },
        { id: 'ph-open', type: 'single_elim', tournament_id: 't-open', config_json: null },
      ],
    },
    matches: { rows: matches },
    vw_tournament_query_matches: {
      rows: [{ match_id: 'm-team', red_name: 'Lyon Blades', blue_name: 'Paris Fers' }],
    },
  });
}

const read = (db: ReturnType<typeof boardOf>) =>
  new ScheduleGridService(db as never, {} as never).listEventSchedule('e1', {
    userId: ANONYMOUS_USER_ID,
    staff: null,
  });

describe('ScheduleGridService — the side keys of a card', () => {
  it('keys a team bout by its teams and a side not known by null', async () => {
    const db = boardOf([
      bout('m-team', 'ph-team', { red_team_id: 'team-lyon', blue_team_id: 'team-paris' }),
      bout('m-placeholder', 'ph-open', {}),
    ]);

    const rows = await read(db);

    expect(rows.map((r) => [r.id, r.redSideId, r.blueSideId, r.redFighterName])).toEqual([
      ['m-placeholder', null, null, null],
      ['m-team', 'team-lyon', 'team-paris', 'Lyon Blades'],
    ]);
    // Two pages: the bouts, then the page after the last id, which is empty.
    expect(selectsFor(db.from, 'matches')).toEqual(Array(2).fill(SELECT));
  });
});

/**
 * What the board's person check needs of a bout (ruling 1131): its Phase and Tournament, and each
 * side's result from the stored winner, so a bracket ends for a person at the bout her side lost.
 */
describe('ScheduleGridService — the block and the result of a card', () => {
  it("sends each bout's Phase and Tournament", async () => {
    const rows = await read(
      boardOf([bout('m-team', 'ph-team', {}), bout('m-open', 'ph-open', {})]),
    );

    expect(rows.map((r) => [r.id, r.phaseId, r.tournamentId])).toEqual([
      ['m-open', 'ph-open', 't-open'],
      ['m-team', 'ph-team', 't-team'],
    ]);
  });

  it("reads a team bout's result from its winning team, not from the Registration columns", async () => {
    const rows = await read(
      boardOf([
        bout('m-team', 'ph-team', {
          status: 'completed',
          red_team_id: 'team-lyon',
          blue_team_id: 'team-paris',
          winner_team_id: 'team-paris',
        }),
      ]),
    );

    expect(rows[0]?.outcome).toEqual({ red: 'loss', blue: 'win' });
  });

  it('reads a completed bout with no winner as a draw, and a double loss as a loss for both', async () => {
    const sides = { status: 'completed', red_registration_id: 'r1', blue_registration_id: 'r2' };
    const rows = await read(
      boardOf([
        bout('m-draw', 'ph-open', sides),
        bout('m-double', 'ph-open', { ...sides, end_reason: 'max_doubles' }),
      ]),
    );

    expect(rows.map((r) => [r.id, r.outcome])).toEqual([
      ['m-double', { red: 'loss', blue: 'loss' }],
      ['m-draw', { red: 'draw', blue: 'draw' }],
    ]);
  });

  it('sends no result until the bout is completed', async () => {
    const rows = await read(
      boardOf([
        bout('m-open', 'ph-open', {
          status: 'running',
          red_registration_id: 'r1',
          blue_registration_id: 'r2',
          winner_registration_id: 'r1',
        }),
      ]),
    );

    expect(rows[0]?.outcome).toBeNull();
  });
});
