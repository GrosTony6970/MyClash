// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, type ApiResult } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { BoutScorers, TeamScorerRow } from '@myclash/types/public-team';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { WhoScoredTable } from '../../_components/WhoScoredTable';
import type * as Table from '../../_components/WhoScoredTable';
import { mapMatchRow, type MatchRow } from './match-row';
import { WhoScored } from './who-scored';

/**
 * "Who scored" under the result of a team bout (slice 4 plan, A8; rulings 723, 1250, 1299; call
 * 15): drawn on a completed bout between two teams only, read once per board of a completed bout.
 */
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
// The real table, watched: the part draws the one shared table (review pass 1, MINOR 2).
vi.mock('../../_components/WhoScoredTable', async (importOriginal) => {
  const actual = await importOriginal<typeof Table>();
  return { ...actual, WhoScoredTable: vi.fn(actual.WhoScoredTable) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCORERS = '/api/v1/matches/m-1/team-scorers';

const row = (
  name: string | null,
  position: number | null,
  scoredByRound: number[],
  taken: number,
): TeamScorerRow => ({
  name,
  position,
  removed: false,
  fighterSlug: null,
  byRound: scoredByRound.map((scored, index) => ({ round: index + 1, scored, taken: 0 })),
  scored: scoredByRound.reduce((sum, n) => sum + n, 0),
  taken,
});

/** Lyon beats Paris 15-12 in one round; a card gave Lyon 1. */
const ONE_ROUND: BoutScorers = {
  rounds: [{ round: 1, red: 15, blue: 12, zeroed: false }],
  roundsWon: { red: 0, blue: 0 },
  duels: null,
  red: {
    rows: [row('Anna Martin', 1, [8], 5), row('Ben Martin', 2, [6], 7)],
    fromCards: [{ round: 1, points: 1 }],
    fromCorrections: [],
    top: { scored: 8, names: ['Anna Martin'] },
  },
  blue: {
    rows: [row('Xavier Roux', 1, [12], 14)],
    fromCards: [{ round: 1, points: 0 }],
    fromCorrections: [],
    top: { scored: 12, names: ['Xavier Roux'] },
  },
};

/** Lyon beats Paris 2 rounds to 1: 5-3, 2-5, 5-4; a Lyon card in round 2 (ruling 1299). */
const BEST_OF_3: BoutScorers = {
  rounds: [
    { round: 1, red: 5, blue: 3, zeroed: false },
    { round: 2, red: 2, blue: 5, zeroed: false },
    { round: 3, red: 5, blue: 4, zeroed: false },
  ],
  roundsWon: { red: 2, blue: 1 },
  duels: null,
  red: {
    rows: [row('Anna Martin', 1, [3, 1, 2], 4), row('Ben Martin', 2, [2, 0, 3], 8)],
    fromCards: [1, 2, 3].map((round) => ({ round, points: round === 2 ? 1 : 0 })),
    fromCorrections: [],
    top: { scored: 6, names: ['Anna Martin'] },
  },
  blue: {
    rows: [row('Xavier Roux', 1, [2, 3, 2], 6), row('Yves Roux', 2, [1, 2, 2], 6)],
    fromCards: [1, 2, 3].map((round) => ({ round, points: 0 })),
    fromCorrections: [],
    top: { scored: 7, names: ['Xavier Roux'] },
  },
};

const TEAM_BOUT = {
  id: 'm-1',
  status: 'completed',
  red_score: 15,
  blue_score: 12,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
};
const bout = (over: Record<string, unknown> = {}): MatchRow =>
  mapMatchRow({ ...TEAM_BOUT, ...over });

let answers: Array<ApiResult<BoutScorers>> = [];
const reads = () => vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === SCORERS);

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  answers = [];
  vi.mocked(apiRequest).mockImplementation(async () => answers.shift() as never);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.mocked(apiRequest).mockReset();
  vi.mocked(WhoScoredTable).mockClear();
  vi.restoreAllMocks();
});

/** The sheet the page holds: 27 live Exchanges and 1 card, unless a test changes it. */
const SHEET = { exchanges: 27, cards: 1, corrections: 0 };

async function show(match: MatchRow, initial: BoutScorers | null = null, live = SHEET) {
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <WhoScored
          matchId="m-1"
          match={match}
          live={live}
          initial={initial}
          redName="Lyon Blades"
          blueName="Paris Rapiers"
        />
      </I18nProvider>,
    ),
  );
  // Lets a read the change started land.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const captions = () => [...container.querySelectorAll('caption')].map((c) => c.textContent);
const cells = (selector: string) =>
  [...container.querySelectorAll(selector)].map((tr) =>
    [...tr.children].map((cell) => cell.textContent),
  );

describe('who scored, on the bout page', () => {
  it('draws one table per team of a completed bout from the server read, and reads nothing', async () => {
    await show(bout(), ONE_ROUND);

    expect(container.querySelector('h2')?.textContent).toBe('Who scored');
    expect(captions()).toEqual(['Lyon Blades', 'Paris Rapiers']);
    expect(reads()).toEqual([]);
    // The one shared table, not a copy (review pass 1, MINOR 2).
    expect(vi.mocked(WhoScoredTable)).toHaveBeenCalled();
  });

  it('never while the bout runs: a running bout whose board moves reads nothing, draws nothing', async () => {
    answers = [{ ok: true, data: ONE_ROUND }];
    await show(bout({ status: 'running', red_score: 3 }));
    await show(bout({ status: 'running', red_score: 4 }));

    expect(reads()).toEqual([]);
    expect(container.innerHTML).toBe('');
  });

  it('never on a bout between two Fighters', async () => {
    answers = [{ ok: true, data: ONE_ROUND }];
    await show(bout({ red_team_id: null, blue_team_id: null, red_registration_id: 'reg-ada' }));

    expect(reads()).toEqual([]);
    expect(container.innerHTML).toBe('');
  });

  it('asks once when the status turns completed, and not again for a change of nothing else', async () => {
    answers = [{ ok: true, data: ONE_ROUND }];
    await show(bout({ status: 'running' }));
    await show(bout());
    // The channel pushes the row again: its end time, no change of the board.
    await show(bout({ ended_at: '2027-06-21T10:05:00.000Z' }));

    expect(reads()).toEqual([['https://api.test', SCORERS, {}]]);
    expect(captions()).toEqual(['Lyon Blades', 'Paris Rapiers']);
  });

  it('a void on a completed bout moves its board: one more read, and the tables follow it', async () => {
    const after: BoutScorers = {
      ...ONE_ROUND,
      blue: { ...ONE_ROUND.blue!, rows: [row('Xavier Roux', 1, [11], 14)] },
    };
    answers = [{ ok: true, data: after }];
    await show(bout(), ONE_ROUND);
    expect(cells('tbody tr')).toContainEqual(['Xavier Roux', '12', '14']);

    await show(bout({ blue_score: 11 }));

    expect(reads()).toHaveLength(1);
    expect(cells('tbody tr')).toContainEqual(['Xavier Roux', '11', '14']);
  });

  it('a void in an earlier round of a completed best-of bout: one more read, and R1 follows it', async () => {
    // Lyon beat Paris 2-1 (5-3, 2-5, 5-4). A Paris hit of R1 is voided: R1 reads 5-2. The score
    // (the last round's) and the round wins (ruling 247) stay; only R1's snapshot moves.
    const rounds = (r1Blue: number) => [
      { round: 1, redScore: 5, blueScore: r1Blue, winnerColor: 'red', endReason: null },
      { round: 2, redScore: 2, blueScore: 5, winnerColor: 'blue', endReason: null },
    ];
    const series = (r1Blue: number) =>
      bout({
        red_score: 5,
        blue_score: 4,
        red_round_wins: 2,
        blue_round_wins: 1,
        rounds_json: rounds(r1Blue),
      });
    const after: BoutScorers = {
      ...BEST_OF_3,
      rounds: [{ round: 1, red: 5, blue: 2, zeroed: false }, ...BEST_OF_3.rounds.slice(1)],
      blue: {
        ...BEST_OF_3.blue!,
        rows: [row('Xavier Roux', 1, [1, 3, 2], 6), row('Yves Roux', 2, [1, 2, 2], 6)],
      },
    };
    answers = [{ ok: true, data: after }];
    await show(series(3), BEST_OF_3);
    expect(cells('tbody tr')).toContainEqual(['Xavier Roux', '2', '3', '2', '7', '6']);

    await show(series(2));

    expect(reads()).toHaveLength(1);
    expect(cells('tbody tr')).toContainEqual(['Xavier Roux', '1', '3', '2', '6', '6']);
  });

  it('a void in a round the doubles limit wiped moves no score: the sheet`s count reads again (closing review 2, M1)', async () => {
    answers = [{ ok: true, data: ONE_ROUND }];
    const zeroed = bout({ red_score: 0, blue_score: 0, end_reason: 'max_doubles' });
    await show(zeroed, ONE_ROUND, { exchanges: 9, cards: 0, corrections: 0 });
    await show(zeroed, null, { exchanges: 8, cards: 0, corrections: 0 });

    expect(reads()).toHaveLength(1);
  });

  it('a reopened bout hides the tables, and its next completion reads again', async () => {
    answers = [{ ok: true, data: ONE_ROUND }];
    await show(bout(), ONE_ROUND);
    await show(bout({ status: 'running' }));

    expect(container.innerHTML).toBe('');
    expect(reads()).toEqual([]);

    await show(bout());
    expect(reads()).toHaveLength(1);
    expect(captions()).toEqual(['Lyon Blades', 'Paris Rapiers']);
  });

  it('keeps only the answer for the board shown: a late answer for an older board is dropped', async () => {
    let landFirst: (answer: ApiResult<BoutScorers>) => void = () => undefined;
    const first = new Promise<ApiResult<BoutScorers>>((resolve) => (landFirst = resolve));
    const after: BoutScorers = {
      ...ONE_ROUND,
      blue: { ...ONE_ROUND.blue!, rows: [row('Xavier Roux', 1, [11], 14)] },
    };
    vi.mocked(apiRequest)
      .mockImplementationOnce(() => first as never)
      .mockImplementationOnce(async () => ({ ok: true, data: after }) as never);

    await show(bout({ status: 'running' }));
    await show(bout()); // the completion's read, in flight
    await show(bout({ blue_score: 11 })); // a void: the second read lands first
    await act(async () => landFirst({ ok: true, data: ONE_ROUND }));

    expect(reads()).toHaveLength(2);
    expect(cells('tbody tr')).toContainEqual(['Xavier Roux', '11', '14']);
  });

  it('a team with no names has no table (ruling 723)', async () => {
    await show(bout(), { ...ONE_ROUND, blue: null });

    expect(captions()).toEqual(['Lyon Blades']);
  });

  it('a bout won by forfeit before the first hit: no table at all, and no line (call 15)', async () => {
    const none = [{ round: 1, points: 0 }];
    const forfeit = { rows: [], fromCards: none, fromCorrections: none, top: null };
    await show(bout({ red_score: 5, blue_score: 0, end_reason: 'forfeit' }), {
      ...ONE_ROUND,
      rounds: [{ round: 1, red: 5, blue: 0, zeroed: false }],
      red: forfeit,
      blue: forfeit,
    });

    expect(container.innerHTML).toBe('');
  });

  const FORFEIT_LINE = 'Ended by forfeit: the board is the forfeit score, not the hits.';

  it.each(['forfeit', 'black_card'])(
    'ended by %s after hits, the board the forfeit`s: the tables, and one muted line (ruling 1302)',
    async (endReason) => {
      // Paris withdraws at 15-12: the forfeit's policy writes 10-0 on the board.
      await show(bout({ red_score: 10, blue_score: 0, end_reason: endReason }), {
        ...ONE_ROUND,
        rounds: [{ round: 1, red: 10, blue: 0, zeroed: false }],
      });

      expect(captions()).toEqual(['Lyon Blades', 'Paris Rapiers']);
      expect(cells('tbody tr')).toContainEqual(['Xavier Roux', '12', '14']);
      const line = [...container.querySelectorAll('p')].filter(
        (p) => p.textContent === FORFEIT_LINE,
      );
      expect(line).toHaveLength(1);
      expect(line[0]!.className).toContain('text-muted');
    },
  );

  it('a failed read draws no table, and says why in the log', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers = [
      {
        ok: false,
        kind: 'http',
        status: 500,
        detail: 'boom',
        code: null,
        details: null,
        validationErrors: null,
      },
    ];
    await show(bout({ status: 'running' }));
    await show(bout());

    expect(reads()).toHaveLength(1);
    expect(container.innerHTML).toBe('');
    expect(logged).toHaveBeenCalledWith('[bout-page] the who-scored read failed', {
      matchId: 'm-1',
      why: 'boom',
    });
  });

  it("an older API's 404 (deploy skew) is a warning, not an error; no table", async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers = [
      {
        ok: false,
        kind: 'http',
        status: 404,
        detail: 'Cannot GET',
        code: null,
        details: null,
        validationErrors: null,
      },
    ];
    await show(bout({ status: 'running' }));
    await show(bout());

    expect(container.innerHTML).toBe('');
    expect(warned).toHaveBeenCalledWith('[bout-page] the who-scored read failed', {
      matchId: 'm-1',
      why: 'Cannot GET',
    });
    expect(failed).not.toHaveBeenCalled();
  });

  it('a best-of-3: a column per round, the total, "Rounds won" from each side, cards per round', async () => {
    await show(
      bout({ red_round_wins: 2, blue_round_wins: 1, red_score: 5, blue_score: 4 }),
      BEST_OF_3,
    );

    // A round's header: "R1" shown, "Round 1" read (`WhoScoredTable.test.tsx`).
    expect(cells('thead tr')[0]!.join('|')).toBe(
      'Fighter|R1Round 1|R2Round 2|R3Round 3|Total|Taken',
    );
    expect(cells('tbody tr')[0]).toEqual(['Anna Martin', '3', '1', '2', '6', '4']);
    expect(captions()).toEqual(['Lyon BladesRounds won 2–1', 'Paris RapiersRounds won 1–2']);
    // Each round's column and its cards add up to that round's board: R2 is 1 + 0 + 1 = 2.
    expect(cells('tfoot tr')).toEqual([['From cards', '0', '1', '0', '1', '']]);
    expect(container.textContent).not.toContain('From cards: 1');
  });

  it('a bout of one round: one column of points, and no "Rounds won" line', async () => {
    await show(bout(), ONE_ROUND);

    expect(cells('thead tr')[0]).toEqual(['Fighter', 'Scored', 'Taken']);
    expect(container.textContent).not.toContain('Rounds won');
    expect(container.textContent).toContain('From cards: 1');
  });
});
