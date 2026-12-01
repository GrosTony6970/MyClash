import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { supabaseChain, writesTo } from '../../common/testing/supabase-chain';
import { MatchesService } from './matches.service';
import {
  BOUT,
  hit,
  phase,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The score after a correction that landed (ruling 1155's shape, the closing review's S2 and S3),
 * through the REAL recompute: a referee taps Undo, the hit is voided, and the read of the sheet
 * after it meets a blip. An error said "the undo failed", and the next tap undid the hit BEFORE.
 */
type Row = Record<string, unknown>;
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };
const SEQUENCE_TAKEN = { code: '23505', message: 'duplicate key', details: '', hint: '' };
const failed = (error: object) => supabaseChain({ data: null, error } as never);

/** The bout and its sheet; `breaks` says which calls fail. */
function doors(
  bout: Record<string, unknown>,
  sheet: Array<Record<string, unknown>>,
  breaks: (table: string, chain: ReturnType<typeof supabaseChain>) => unknown,
) {
  const t = setup(bout, sheet, RUNNING_EVENT);
  const real = t.db.service.from;
  t.db.service.from = vi.fn((table: string) => {
    if (table === 'match_events') return supabaseChain({ data: null, error: null });
    if (table === 'audit_log') return supabaseChain({ data: null, error: null });
    const chain = real(table);
    return (breaks(table, chain) as typeof chain | undefined) ?? chain;
  }) as never;
  const matches = new MatchesService(
    t.db as never,
    t.service as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { ...t, matches };
}

const inPlay = () =>
  storedBout({ status: 'running', winner_registration_id: null, end_reason: null });
const SHEET = [hit(1, 'red', 3), hit(2, 'red', 2), hit(3, 'blue', 2)];
const reported = () => vi.mocked(captureApiException).mock.calls;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
  quietFailedCalls();
});

/** Every read of the sheet's cards fails: `loadBout` throws. */
const cardsUnread = (table: string) =>
  table === 'match_penalties' ? failed(FETCH_FAILED) : undefined;

describe('a correction that landed, its score not read again', () => {
  const error = () => vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

  it.each([
    ['void', 'matches/exchange-void', false],
    ['restore', 'matches/exchange-restore', true],
  ] as const)('a %s answers done, with one report', async (what, door, voided) => {
    const lines = error();
    const sheet = [...SHEET.slice(0, 2), { ...SHEET[2]!, voided, recorded_at: '2026-01-01' }];
    const t = doors(inPlay(), sheet, cardsUnread);
    const answer =
      what === 'void'
        ? t.matches.voidExchange('e3', {} as never)
        : t.matches.revertVoidExchange('e3');

    await expect(answer).resolves.toMatchObject({ id: 'e3' });

    expect(writesTo(t.db, 'exchanges').map((write) => (write.row as Row)['voided'])).toEqual([
      !voided,
    ]);
    expect(reported().map(([, at]) => at)).toEqual([{ door }]);
    expect(lines.mock.calls.map(([line]) => String(line))).toEqual([
      expect.stringContaining(`Match ${BOUT} was not scored again (${door}): `),
    ]);
  });

  it('an edit answers done, with one report', async () => {
    error();
    const t = doors(inPlay(), SHEET, (table, chain) => {
      if (table === 'exchanges') {
        chain.insert = vi.fn(() => supabaseChain({ data: { id: 'e9' }, error: null })) as never;
      }
      return cardsUnread(table);
    });

    await expect(
      t.matches.editExchange('e3', {
        type: 'clean',
        firstStrikerColor: 'red',
        firstStrikeValue: 1,
      } as never),
    ).resolves.toEqual({ id: 'e9' });

    expect(reported().map(([, at]) => at)).toEqual([{ door: 'matches/exchange-edit' }]);
  });

  it('a bout that cannot be read is reported as unread, never as gone', async () => {
    const lines = error();
    const t = doors(inPlay(), SHEET, (table) =>
      table === 'matches' ? failed(FETCH_FAILED) : undefined,
    );

    await expect(t.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 0,
      blueScore: 0,
    });

    expect(reported()).toEqual([
      [new OwnWordsError('the read of matches: no code'), { door: 'scoring/score-read' }],
    ]);
    expect(lines.mock.calls.map(([line]) => line)).toEqual(['the read of matches failed: no code']);
  });

  it('a bout that is gone says so, and reports nothing', async () => {
    const lines = error();
    const t = doors(inPlay(), SHEET, () => undefined);

    await t.service.recomputeMatchScore('no-such-bout');

    expect(reported()).toEqual([]);
    expect(lines.mock.calls.map(([line]) => line)).toEqual([
      'Cannot recompute score for match no-such-bout: not found',
    ]);
  });
});

describe('the question before a correction (rulings 226, 247)', () => {
  it('a bout that cannot be read stops the void before its write', async () => {
    const t = doors(inPlay(), SHEET, (table) =>
      table === 'matches' ? failed(FETCH_FAILED) : undefined,
    );

    await expect(t.matches.voidExchange('e3', {} as never)).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );

    expect(t.db.writes).toEqual([]);
  });

  it('a bout that cannot be read stops the colour swap before its call', async () => {
    const t = doors(inPlay(), SHEET, (table) =>
      table === 'matches' ? failed(FETCH_FAILED) : undefined,
    );

    await expect(t.service.assertNoRecordHolds(BOUT)).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
  });
});

/**
 * A semi-final of a running Event ended on time, 5-2. The organiser edits a hit: the void lands and
 * the insert is refused. The put-back must leave the bout as it was (ruling 226): a judged recompute
 * hands back any bout ended on time, changed or not, and the winner left the final.
 */
describe('an edit that was not saved', () => {
  const finished = () =>
    storedBout({ match_number_label: 'SF1', phases: phase('single_elim'), blue_score: 2 });
  const breakInsert = (table: string, chain: ReturnType<typeof supabaseChain>) => {
    if (table !== 'exchanges') return undefined;
    chain.insert = vi.fn(() => failed(SEQUENCE_TAKEN)) as never;
    return chain;
  };

  it('leaves a finished bout finished, with its winner, and the bracket is not told', async () => {
    const sheet = SHEET.map((row) => ({ ...row, recorded_at: '2026-01-01T00:00:00Z' }));
    const t = doors(finished(), sheet, (table, chain) => {
      if (table !== 'exchanges') return undefined;
      // The put-back's row, as the void left it: the double keeps its rows.
      const { update } = chain;
      chain.update = vi.fn((row: Record<string, unknown>) =>
        row['voided'] === false
          ? supabaseChain({ data: [{ id: 'e2' }], error: null } as never)
          : update(row),
      ) as never;
      return breakInsert(table, chain);
    });

    const edit = t.matches.editExchange('e2', {
      type: 'clean',
      firstStrikerColor: 'red',
      firstStrikeValue: 1,
    } as never);

    await expect(edit).rejects.toBeInstanceOf(BadRequestException);
    expect(t.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(t.matchCompletion.onResultChanged).not.toHaveBeenCalled();
    const scored = writesTo(t.db, 'matches');
    expect(scored).toHaveLength(1);
    expect(scored[0]?.row).toMatchObject({ red_score: 5, blue_score: 2 });
    expect(scored[0]?.row).not.toHaveProperty('status');
  });
});
