import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { ClockService } from './clock.service';
import { ScoringService } from './scoring.service';

/**
 * Ruling 331: a bout a forfeit record cut short reads its sheet again once the
 * clock has put it back in play.
 *
 * Martin won by forfeit, 0-5 by the Tournament's forfeit rule, over a sheet
 * that read 3-2. The referee pressed Reopen. The forfeit was taken back, and
 * the 0-5 stayed on the paused bout until the next hit: a clock End before it
 * named Martin again.
 */
const BOUT = 'm1';
const HALTED = { status: 'halted' };
const AFTER_THE_SHEET = { status: 'halted', read: 'again' };
const FAULT = { data: null, error: { message: 'down' } };

type Seed = Record<string, unknown>;
const record = (found: string, more: Seed = {}) => ({
  match_id: BOUT,
  voided_at: null,
  previous_match_state: { status: found },
  reason: 'voluntary',
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  ...more,
});
/** The bout of Chloé, a reserve, read with a record. */
const ITS_BOUT = {
  red_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_registration_id: 'reg-marc',
  blue_team_id: null,
};
const ON = { forfeiting_registration_id: 'reg-chloe', forfeiting_team_id: null, matches: ITS_BOUT };
/** Paul's: she has his place. */
const LEFT = { ...ON, forfeiting_registration_id: 'reg-paul' };

/** What a record's completion writes on its bout: Marc won by forfeit. */
const FORFEITED_RESULT = {
  end_reason: 'forfeit',
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
};
/** Won at the cap, on the board. */
const WON_AT_THE_CAP = {
  end_reason: 'first_to_points',
  winner_registration_id: 'reg-chloe',
  winner_team_id: null,
};
/** Another bout, completed and cut short by a forfeit: a read that names no bout finds it. */
const OTHER_BOUT = { id: 'other', status: 'completed', ...FORFEITED_RESULT };
const OTHER_RECORD = record('paused', { match_id: 'other' });

function setup(
  status: string,
  records: Seed[],
  faults: { bout?: boolean; record?: boolean } = {},
  result: Seed = FORFEITED_RESULT,
) {
  const db = mockSupabase({
    matches: faults.bout ? FAULT : { rows: [OTHER_BOUT, { id: BOUT, status, ...result }] },
    match_forfeits: faults.record ? FAULT : { rows: [OTHER_RECORD, ...records] },
  });
  const steps: string[] = [];
  const clock = {
    clockAction: vi.fn(async () => {
      steps.push('clock');
      return HALTED;
    }),
    getClockState: vi.fn().mockResolvedValue(AFTER_THE_SHEET),
  };
  const scoring = new ScoringService(db as never, undefined as never, clock as never);
  const recompute = vi.spyOn(scoring, 'recomputeMatchScore').mockImplementation(async () => {
    steps.push('sheet');
    return { redScore: 3, blueScore: 2 };
  });
  return { db, clock, scoring, recompute, steps };
}

const ACTOR = { userId: 'u1' };
const FORFEITED = [record('paused')];

describe('ScoringService.clockAction — the sheet after the clock (ruling 331)', () => {
  it.each(['paused', 'running', 'scheduled'])(
    'a bout a record ended while it was %s reads its sheet after the Reopen',
    async (found) => {
      const { clock, scoring, steps } = setup('completed', [record(found)]);

      const state = await scoring.clockAction(BOUT, 'reopen', 'why', ACTOR, true);

      // The door hands the clock what an End asks the sheet (`SheetEnds`).
      expect(clock.clockAction.mock.calls).toEqual([
        [BOUT, 'reopen', 'why', ACTOR, true, undefined, expect.any(Function)],
      ]);
      expect(steps).toEqual(['clock', 'sheet']);
      // The sheet can end the bout and its clock: the state is read after it.
      expect(state).toBe(AFTER_THE_SHEET);
    },
  );

  it('a Start on a bout forfeited before it began reads the sheet too', async () => {
    const { scoring, steps } = setup('completed', [record('scheduled')]);

    await scoring.clockAction(BOUT, 'start');

    expect(steps).toEqual(['clock', 'sheet']);
  });

  it('a bout the board ended is not scored again: its sheet would end it at once', async () => {
    const { clock, scoring, recompute } = setup('completed', []);

    await expect(scoring.clockAction(BOUT, 'reopen')).resolves.toBe(HALTED);

    expect(recompute).not.toHaveBeenCalled();
    expect(clock.getClockState).not.toHaveBeenCalled();
  });

  it('nor is a bout fought to its end and then overridden (ruling 323)', async () => {
    const { scoring, recompute } = setup('completed', [record('completed')]);

    await scoring.clockAction(BOUT, 'reopen');

    expect(recompute).not.toHaveBeenCalled();
  });

  it('nor is a bout whose record was already taken back', async () => {
    const { scoring, recompute } = setup('completed', [
      record('paused', { voided_at: '2026-04-25T09:00:00.000Z' }),
    ]);

    await scoring.clockAction(BOUT, 'reopen');

    expect(recompute).not.toHaveBeenCalled();
  });

  it('nor is one a reserve fought to its end: the record they closed holds nothing (ruling 1215)', async () => {
    const { scoring, recompute } = setup('completed', [
      record('scheduled', { replaced_at: '2026-04-25T09:00:00.000Z' }),
    ]);

    await scoring.clockAction(BOUT, 'reopen');

    expect(recompute).not.toHaveBeenCalled();
  });

  // Paul did not show, Chloé was seated, and the close of his record met a blip. She won at the
  // cap: her sheet, counted again, would complete the bout again in the same call.
  it('nor is one a reserve fought to its end, the close of the record failed', async () => {
    const { clock, scoring, recompute } = setup('completed', [record('scheduled', LEFT)]);

    await expect(scoring.clockAction(BOUT, 'reopen')).resolves.toBe(HALTED);

    expect(clock.clockAction).toHaveBeenCalledTimes(1);
    expect(recompute).not.toHaveBeenCalled();
  });

  // A forfeit of Chloé's, its send cut short before her bout was completed: she stayed on it and
  // won it at the cap. The record holds no result of the bout, whatever it found.
  it.each([
    ['her winner', WON_AT_THE_CAP],
    ['her reason', { ...FORFEITED_RESULT, end_reason: 'first_to_points' }],
    ['another winner', { ...FORFEITED_RESULT, winner_registration_id: 'reg-chloe' }],
  ])('nor is one fought to its end under a record cut short (%s)', async (_, result) => {
    const { clock, scoring, recompute } = setup('completed', [record('running', ON)], {}, result);

    await expect(scoring.clockAction(BOUT, 'reopen')).resolves.toBe(HALTED);

    expect(clock.clockAction).toHaveBeenCalledTimes(1);
    expect(recompute).not.toHaveBeenCalled();
  });

  it.each([
    ['a record whose Fighter left', LEFT],
    ['a record cut short, its Fighter still on the bout', ON],
  ])('that Reopen, over the real clock: the result stays undone (%s)', async (_, side) => {
    const at = (minute: number) => `2026-04-25T09:0${minute}:00.000Z`;
    const event = (sequence: number, type: string) => ({
      id: `e${sequence}`,
      match_id: BOUT,
      sequence,
      type,
      occurred_at: at(sequence),
      reason: null,
      adjustment_ms: null,
    });
    const db = mockSupabase({
      matches: {
        rows: [
          {
            id: BOUT,
            ...ITS_BOUT,
            status: 'completed',
            red_score: 5,
            blue_score: 3,
            winner_registration_id: 'reg-chloe',
            end_reason: 'first_to_points',
            locked_at: null,
            started_at: at(1),
            rounds_json: null,
            current_round: 1,
            match_number_label: 'P1M1',
            phases: { type: 'single_elim', tournaments: { ruleset_config: {} } },
          },
        ],
      },
      match_events: { rows: [event(1, 'start'), event(2, 'end')] },
      match_forfeits: { rows: [record('running', side)] },
      exchanges: { rows: [] },
      match_penalties: { rows: [] },
    });
    const completion = { onMatchUncompleted: vi.fn(async () => undefined) };
    const clock = new ClockService(db as never, completion as never);
    const scoring = new ScoringService(db as never, undefined as never, clock);

    await scoring.clockAction(BOUT, 'reopen');

    expect(completion.onMatchUncompleted).toHaveBeenCalledTimes(1);
    // One write of the bout: the Reopen's. No count after it.
    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'paused', winner_registration_id: null, end_reason: null }),
    ]);
    expect(selectsFor(db.from, 'exchanges')).toEqual([]);
  });

  it('the live record of the Fighter on the bout is read beside it', async () => {
    const { scoring, steps } = setup('completed', [
      record('scheduled', LEFT),
      record('paused', ON),
    ]);

    await scoring.clockAction(BOUT, 'reopen');

    expect(steps).toEqual(['clock', 'sheet']);
  });

  it('a team’s record never left its bout', async () => {
    const team = { ...LEFT, forfeiting_registration_id: null, forfeiting_team_id: 'team-a' };
    const { scoring, steps } = setup('completed', [record('paused', team)]);

    await scoring.clockAction(BOUT, 'reopen');

    expect(steps).toEqual(['clock', 'sheet']);
  });

  it('a bout being fought pays one read, and its sheet is not read', async () => {
    // Its send stopped after the record: the bout was never completed.
    const { db, scoring, recompute } = setup('running', FORFEITED);

    await scoring.clockAction(BOUT, 'halt');

    expect(recompute).not.toHaveBeenCalled();
    expect(selectsFor(db.from, 'match_forfeits')).toEqual([]);
  });

  it.each<'end' | 'reset_clock'>(['end', 'reset_clock'])(
    '%s reads nothing: it takes no bout out of completed',
    async (action) => {
      const { db, scoring, recompute } = setup('completed', FORFEITED);

      await scoring.clockAction(BOUT, action);

      expect(recompute).not.toHaveBeenCalled();
      expect(selectsFor(db.from, 'matches')).toEqual([]);
    },
  );

  it('asks for the status of this bout and for its live records', async () => {
    const { db, scoring } = setup('completed', FORFEITED);

    await scoring.clockAction(BOUT, 'reopen');

    expect(selectsFor(db.from, 'matches')).toEqual([
      'status, end_reason, winner_registration_id, winner_team_id, red_score, blue_score',
    ]);
    expect(selectsFor(db.from, 'match_forfeits')).toEqual([
      'reason, winner_registration_id, winner_team_id, previous_match_state, forfeiting_registration_id, forfeiting_team_id, matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)',
    ]);
    expect(filtersFor(db.from, 'match_forfeits', 'is')).toEqual([
      ['voided_at', null],
      ['replaced_at', null],
    ]);
  });

  it.each<'bout' | 'record'>(['bout', 'record'])(
    'a failed read of the %s is an error, and the clock is not asked',
    async (read) => {
      const { clock, scoring } = setup('completed', FORFEITED, { [read]: true });

      await expect(scoring.clockAction(BOUT, 'reopen')).rejects.toThrow(
        /^Could not read .*: down$/,
      );

      expect(clock.clockAction).not.toHaveBeenCalled();
    },
  );

  it('a Reopen the clock refuses reads no sheet', async () => {
    const { clock, scoring, recompute } = setup('completed', FORFEITED);
    clock.clockAction.mockRejectedValue(new Error('forfeit_withdrew_fighter'));

    await expect(scoring.clockAction(BOUT, 'reopen')).rejects.toThrow('forfeit_withdrew_fighter');

    expect(recompute).not.toHaveBeenCalled();
  });

  it('a sheet that cannot be read does not undo the Reopen', async () => {
    const { scoring, recompute } = setup('completed', FORFEITED);
    recompute.mockRejectedValue(new Error('no sheet'));

    await expect(scoring.clockAction(BOUT, 'reopen')).resolves.toBe(AFTER_THE_SHEET);
  });

  it('is the door the clock route goes through', () => {
    const controller = readFileSync(join(__dirname, 'matches.controller.ts'), 'utf8');

    expect(controller).toContain('return this.matches.clockAction(');
    expect(controller).not.toContain('this.clock.clockAction(');
  });
});
