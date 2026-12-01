import { HttpException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import {
  selectsFor,
  supabaseChain,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { BOUT_COLUMNS } from './clock.service';
import { NOW, press, row, setup as clockSetup } from './clock-late-press.fixtures';
import { builtInResolver } from './built-in-resolver.fixtures';
import { hit } from './scoring.service.corrections.fixtures';
import { MATCH_ROW_SELECT, ScoringService } from './scoring.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Rulings 1156 and 1157: the End judges the sheet, never a stale row.
 *
 * Blue leads 4 - 3 on the bout's row. Red strikes for 2, and the sheet reads Red 5 - Blue 4. The
 * write of that score fails (ruling 1155: the hit is saved, the score is reported), so the row
 * still says Blue 4 - 3. The referee presses End. The End judged the row: Blue won "on time", and
 * nothing healed it. Now the End saves the sheet's score first, through the real clock, at the
 * desk (`clockAction`) and from a tablet's queue (`latePress`).
 */
const RUNNING = [row(1, 'start', '10:00:00')];
const SHEET = [hit(1, 'red', 3), hit(2, 'blue', 2), hit(3, 'blue', 2), hit(4, 'red', 2)];
/** The row the failed write left: Blue 4 - Red 3. */
const STALE = { red_score: 3, blue_score: 4, end_reason: null, winner_team_id: null };

/** The bout's copy of its rules: first to `pointCap`, one bout. */
const rules = (pointCap: number) => ({
  match_rules: {
    ruleset_code: 'TF_v1',
    ruleset_version: '1.1.0',
    ruleset_config: { matchFormat: { pointCap, bestOf: { pool: 1, bracket: 1, finals: 1 } } },
    scoring_config_json: {},
  },
});

const CHECK_VIOLATION = {
  code: '23514',
  message: 'new row for relation "matches" violates check constraint "matches_score_check"',
  details: 'Failing row contains (m1, 5, 4).',
  hint: null,
};
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };
/** A PostgREST error, as the client hands it back. */
type Failure = { message: string; code?: string };

/**
 * The real scorer over the real clock, on one bout. The bout's row takes the scorer's writes
 * (the score), so a read after one sees it; `failScore` fails every score write, `failRead` the
 * `nth` read of `select` on the bout.
 */
function endOn(bout: SupabaseRow) {
  const t = clockSetup(RUNNING, { ...STALE, ...bout }, 'running', SHEET);
  const leagueRescore = { afterResultWrite: vi.fn() };
  const scoring = new ScoringService(
    t.db as never,
    builtInResolver(),
    t.clock,
    t.completion as never,
    leagueRescore as never,
  );
  const failures = {
    score: null as Failure | null,
    read: null as null | [string, number, Failure],
  };
  const real = t.db.service.from;
  let reads = 0;
  t.db.service.from = vi.fn((table: string) => {
    const chain = real(table);
    if (table !== 'matches') return chain;
    const { update, select } = chain;
    chain.update = vi.fn((columns: Record<string, unknown>) => {
      if (!('red_score' in columns)) return update(columns);
      if (failures.score) return supabaseChain({ data: null, error: failures.score });
      t.bouts[0] = { ...t.bouts[0], ...columns };
      return update(columns);
    }) as never;
    chain.select = vi.fn((columns: string) => {
      const failing = failures.read;
      if (failing && columns === failing[0] && ++reads === failing[1]) {
        return supabaseChain({ data: null, error: failing[2] });
      }
      return select(columns);
    }) as never;
    return chain;
  }) as never;
  const doors = {
    desk: () => scoring.clockAction('m1', 'end'),
    tablet: () => scoring.latePress('m1', 'end', press('10:30:00')),
  };
  return {
    ...t,
    leagueRescore,
    doors,
    failScore: (error: Failure) => (failures.score = error),
    failRead: (columns: string, nth: number, error: Failure) =>
      (failures.read = [columns, nth, error]),
  };
}

const thrown = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (error: unknown) => error,
  );

type Door = 'desk' | 'tablet';
const DOORS: Door[] = ['desk', 'tablet'];

describe('the End judges the sheet, at both doors (rulings 1156, 1157)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(DOORS)(
    '%s: a save of the sheet that the database refuses is a 500, and nothing ends',
    async (door) => {
      const t = endOn(rules(5));
      t.failScore(CHECK_VIOLATION);

      const error = await thrown(t.doors[door]());

      // Always a fault on this path, even for a refusal code: the pad sends the End again.
      expect(error).toBeInstanceOf(OwnWordsError);
      expect(error).not.toBeInstanceOf(HttpException);
      expect((error as Error).message).toBe(
        'the write of the Match score: check_violation (23514)',
      );
      expect(writesTo(t.db, 'match_events')).toEqual([]);
      expect(writesTo(t.db, 'matches')).toEqual([]);
      expect(t.completion.onMatchCompleted).not.toHaveBeenCalled();
      expect(t.leagueRescore.afterResultWrite).not.toHaveBeenCalled();
    },
  );

  it.each(DOORS)('%s: the save lands and the sheet at the cap gives Red the bout', async (door) => {
    const t = endOn(rules(5));

    await t.doors[door]();

    const [saved] = writesTo(t.db, 'matches');
    expect(saved?.row).toMatchObject({
      red_score: 5,
      blue_score: 4,
      status: 'completed',
      winner_registration_id: 'red',
      end_reason: 'first_to_points',
    });
    // One End row: the bout's own, from the save that ended it. The press adds nothing.
    const ends = writesTo(t.db, 'match_events').filter(
      (w) => (w.row as SupabaseRow)['type'] === 'end',
    );
    expect(ends).toHaveLength(1);
    expect(t.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  });

  it.each(DOORS)(
    '%s: the save lands below the cap, the door lays it over its read: Red wins on time',
    async (door) => {
      const t = endOn(rules(7));

      await t.doors[door]();

      const [saved, completed] = writesTo(t.db, 'matches');
      expect(saved?.row).toEqual({ red_score: 5, blue_score: 4, updated_at: NOW });
      expect(completed?.row).toMatchObject({
        status: 'completed',
        winner_registration_id: 'red',
        end_reason: 'time_limit',
      });
      // No read again: one snapshot, the door's read and the score the save wrote.
      expect(selectsFor(t.db.from, 'matches')).toEqual([BOUT_COLUMNS, MATCH_ROW_SELECT, 'id']);
      expect(t.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
    },
  );

  it.each(DOORS)('%s: a row read that fails on the End path is a 500', async (door) => {
    const t = endOn(rules(7));
    t.failRead(MATCH_ROW_SELECT, 1, FETCH_FAILED);

    const error = await thrown(t.doors[door]());

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('the read of matches: no code');
    expect(writesTo(t.db, 'match_events')).toEqual([]);
    expect(writesTo(t.db, 'matches')).toEqual([]);
  });

  // T14 review, Minor 1: a desk's Reset lands between the save and the End's write. The End
  // judges the row its door read with the saved score, and its write meets the Reset: refused for
  // what it is. A read again judged the reset row (0 - 0, not started) and refused for another.
  it.each(DOORS)(
    '%s: a Reset after the save refuses the End as a press before it',
    async (door) => {
      // A bracket bout: level at time, it may not end (a draw is no result there).
      const bracket = {
        phases: { type: 'single_elim', tournaments: { events: { status: 'running' } } },
      };
      const t = endOn({ ...rules(7), ...bracket });
      const scorer = t.db.service.from;
      t.db.service.from = vi.fn((table: string) => {
        const chain = scorer(table);
        if (table !== 'matches') return chain;
        const { update } = chain;
        chain.update = vi.fn((columns: Record<string, unknown>) => {
          const written = update(columns);
          if ('red_score' in columns) {
            t.bouts[0] = { ...t.bouts[0], status: 'scheduled', red_score: 0, blue_score: 0 };
          }
          return written;
        }) as never;
        return chain;
      }) as never;

      const error = await thrown(t.doors[door]());

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getResponse()).toMatchObject({ code: 'scored_before_reset' });
      // The End's row is taken back: the reset bout keeps a clean timeline.
      expect(writesTo(t.db, 'match_events').map((w) => w.op)).toEqual(['insert', 'delete']);
    },
  );
});
