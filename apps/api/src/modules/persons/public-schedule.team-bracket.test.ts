import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { resolvePhaseBouts, resolvePoolBouts } from '../schedule/duty-windows';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { resolvePoolBlocks } from '../schedule/pool-block-ends';
import { PublicScheduleService } from './public-schedule.service';

/**
 * A member is out of a bracket when her team is, whoever fought the losing bout (ruling 1275). Her
 * page still lists only the bouts she fought (ruling 1182).
 *
 * The story: the Team Open bracket runs 09:00 to 18:00, each bout five minutes. Lyon beats Rome in
 * the quarter-final at 09:00 (Anna and Chloé fight it); Chloé leaves Lyon at 10:30. Ben fights the
 * semi-final at 11:00, which Lyon loses to Paris. Dora is on Lyon all day and fights nothing.
 */
vi.mock('../schedule/duty-windows', () => ({
  resolveDutyWindows: vi.fn(),
  resolvePoolBouts: vi.fn(),
  resolvePhaseBouts: vi.fn(),
}));
vi.mock('../schedule/match-lengths', () => ({ resolveMatchLengths: vi.fn() }));
vi.mock('../schedule/next-bout-end', () => ({ resolveNextBoutEnds: vi.fn() }));
vi.mock('../schedule/pool-block-ends', () => ({ resolvePoolBlocks: vi.fn() }));

beforeEach(() => {
  vi.mocked(resolvePoolBouts).mockResolvedValue([]);
  vi.mocked(resolvePoolBlocks).mockResolvedValue(new Map());
  vi.mocked(resolveMatchLengths).mockImplementation(
    async (_db, _eventId, inputs) => new Map(inputs.map((input) => [input.id, 5])),
  );
});
afterEach(() => vi.clearAllMocks());

const NAMES: Record<string, string> = {
  lyon: 'Lyon Blades',
  paris: 'Paris Sabres',
  rome: 'Rome',
  milan: 'Milan',
};
const at = (time: string) => `2027-05-22T${time}:00.000Z`;
type Row = Record<string, unknown> & { id: string };

/** A bout of the bracket; `winner` makes it a finished one. A side not filled yet is null. */
function bout(id: string, time: string, red: string | null, blue: string, winner?: string): Row {
  return {
    id,
    match_number_label: id,
    status: winner ? 'completed' : 'scheduled',
    scheduled_at: at(time),
    started_at: winner ? at(time) : null,
    ended_at: winner ? at(time) : null,
    phase_id: 'phase-b',
    pool_id: null,
    lice_id: null,
    planned_duration_override_minutes: null,
    red_score: 0,
    blue_score: 0,
    winner_registration_id: null,
    winner_team_id: winner ?? null,
    end_reason: null,
    match_rules: { ruleset_config: {} },
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: red,
    blue_team_id: blue,
    red_team: red && { id: red, name: NAMES[red], color: null, logo_url: null },
    blue_team: { id: blue, name: NAMES[blue], color: null, logo_url: null },
    pools: null,
    lices: null,
    bracket_slots: null,
    swiss_rounds: null,
    phases: {
      type: 'single_elim',
      config_json: null,
      tournaments: {
        id: 't-open',
        name: 'Team Open',
        scoring_config_json: null,
        status: 'published',
        weapon: null,
      },
    },
  };
}

const slot = (person: string, from: string, to?: string, team = 'lyon'): Row => ({
  id: team === 'lyon' ? `s-${person}` : `s-${person}-${team}`,
  person_id: `p-${person}`,
  team_id: team,
  tournament_id: 't-open',
  position: 1,
  created_at: at(from),
  retired_at: to ? at(to) : null,
  teams: { name: NAMES[team] },
});
const lineup = (matchId: string, person: string, team = 'lyon'): Row => ({
  id: `l-${matchId}-${person}`,
  match_id: matchId,
  team_id: team,
  team_slot_id: team === 'lyon' ? `s-${person}` : `s-${person}-${team}`,
  voided: false,
});

const QUARTER = bout('m-quarter', '09:00', 'lyon', 'rome', 'lyon');
const SEMI = bout('m-semi', '11:00', 'paris', 'lyon', 'paris');
const FINAL = bout('m-final', '17:55', 'paris', 'milan');
/** Lyon fights on: a bronze match after the semi-final lost. */
const BRONZE = bout('m-bronze', '16:00', 'lyon', 'milan');

/** Every bout of the bracket, whoever fights it, as the bracket read answers it. */
function bracketRead(bouts: Row[]) {
  vi.mocked(resolvePhaseBouts).mockResolvedValue(
    bouts.map((b) => ({
      id: b.id,
      poolId: null,
      phaseId: 'phase-b',
      status: b['status'] as string,
      startMs: Date.parse(b['scheduled_at'] as string),
      endMs: Date.parse(b['scheduled_at'] as string) + 5 * 60_000,
      teams: {
        red: b['red_team_id'] as string | null,
        blue: b['blue_team_id'] as string,
        winner: b['winner_team_id'] as string | null,
        endReason: null,
      },
    })),
  );
}

/** Rows of the story, and `more`: what a case adds. */
async function pageOf(person: string, bouts: Row[], more: { slots?: Row[]; lineups?: Row[] } = {}) {
  bracketRead(bouts);
  const db = mockSupabase({
    persons: { rows: [{ id: `p-${person}`, global_person_id: null }] },
    events: { rows: [{ id: 'e-1', timezone: 'Europe/Paris' }] },
    registrations: { rows: [] },
    team_slots: {
      rows: [
        slot('anna', '07:00'),
        slot('chloe', '07:00', '10:30'),
        slot('ben', '07:00'),
        slot('dora', '07:00'),
        ...(more.slots ?? []),
      ],
    },
    matches: { rows: bouts },
    match_lineups: {
      rows: [
        lineup('m-quarter', 'anna'),
        lineup('m-quarter', 'chloe'),
        lineup('m-semi', 'ben'),
        ...(more.lineups ?? []),
      ],
    },
    exchanges: { rows: [] },
  } as never);
  const privacy = { canSeeWorkshops: vi.fn(async () => false) };
  const service = new PublicScheduleService(db as never, privacy as never, {} as never);
  const schedule = await service.getSchedule('e-1', `p-${person}`, null);
  return {
    bouts: schedule.matches.map((m) => m.id),
    bracket: schedule.phaseSpans.map((span) => [span.startsAt, span.endsAt]),
  };
}

const UNTIL_THE_SEMI = [[at('09:00'), at('11:05')]];
const UNTIL_THE_END = [[at('09:00'), at('18:00')]];

describe('a member is out of a bracket when her team is (ruling 1275)', () => {
  const DAY = [QUARTER, SEMI, FINAL];

  it('Anna fought the won quarter-final, Ben the lost semi-final: Anna is free from its end', async () => {
    expect(await pageOf('anna', DAY)).toEqual({ bouts: ['m-quarter'], bracket: UNTIL_THE_SEMI });
  });

  it('Ben, who fought the loss, is free from its end too', async () => {
    expect(await pageOf('ben', DAY)).toEqual({ bouts: ['m-semi'], bracket: UNTIL_THE_SEMI });
  });

  it('Chloé left after the won quarter-final: free when her team is out', async () => {
    expect(await pageOf('chloe', DAY)).toEqual({ bouts: ['m-quarter'], bracket: UNTIL_THE_SEMI });
  });

  it('Chloé stays busy while the team she left has a bout to fight there', async () => {
    const page = await pageOf('chloe', [...DAY, BRONZE]);
    expect(page).toEqual({ bouts: ['m-quarter'], bracket: UNTIL_THE_END });
  });

  // Review R7/T18 M1: the "already listed" guard of `teamBracketBouts`. Chloé moves to Paris at
  // 10:30 and fights Paris's semi-final against Lyon, which Paris wins; the final has no Paris yet
  // (no automatic advance). Read again from Lyon's side, her own win would be a loss, and she out.
  it('Chloé fights for Paris the semi-final Paris wins against Lyon: still in, not out with Lyon', async () => {
    const semi = bout('m-semi', '11:00', 'lyon', 'paris', 'paris');
    const final = bout('m-final', '17:55', null, 'milan');
    const page = await pageOf('chloe', [QUARTER, semi, final], {
      slots: [slot('chloe', '10:30', undefined, 'paris')],
      lineups: [lineup('m-semi', 'chloe', 'paris')],
    });
    expect(page).toEqual({ bouts: ['m-quarter', 'm-semi'], bracket: UNTIL_THE_END });
  });

  it('Dora fought no bout of it: none is on her page once her team is out, so she is free', async () => {
    expect(await pageOf('dora', DAY)).toEqual({ bouts: [], bracket: [] });
    // While her team fights on, its next bout is hers (ruling 1189), and so is the bracket.
    expect(await pageOf('dora', [...DAY, BRONZE])).toEqual({
      bouts: ['m-bronze'],
      bracket: UNTIL_THE_END,
    });
  });
});
