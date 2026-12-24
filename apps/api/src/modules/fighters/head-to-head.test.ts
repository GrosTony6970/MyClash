import { describe, expect, it } from 'vitest';
import type { HeadToHeadCount, HeadToHeadLine } from '@myclash/types/head-to-head';
import { type BoutBetween, headToHeadOf } from './head-to-head';

/** The rule of head-to-head: which bouts count, for whom, and in which order (1740, 1741). */

const START = '2025-03-14T09:00:00+00:00';

/** A bout between Martin (A, `reg-a`) and Dupont (B, `reg-b`), Martin in red unless it says not. */
function bout(id: string, over: Partial<BoutBetween['bout']> = {}, more: Partial<Extra> = {}) {
  const sideOfA = more.sideOfA ?? 'red';
  const [red, blue] = sideOfA === 'red' ? ['reg-a', 'reg-b'] : ['reg-b', 'reg-a'];
  return {
    sideOfA,
    bout: {
      id,
      red_registration_id: red,
      blue_registration_id: blue,
      winner_registration_id: 'reg-a',
      red_score: 7,
      blue_score: 5,
      end_reason: null,
      started_at: START,
      scheduled_at: START,
      created_at: START,
      ...over,
    },
    tournament: {
      name: 'Longsword Open',
      weapon: 'longsword',
      events: {
        name: 'FAL',
        slug: 'fal',
        start_date: more.day ?? '2025-03-14',
        event_kind: more.kind ?? 'standard',
      },
    },
  } satisfies BoutBetween;
}
interface Extra {
  sideOfA: 'red' | 'blue';
  day: string;
  kind: string;
}

const count = (over: Partial<HeadToHeadCount>): HeadToHeadCount => ({
  meetings: 0,
  winsA: 0,
  winsB: 0,
  draws: 0,
  doubleLosses: 0,
  ...over,
});
const brief = (line: HeadToHeadLine | undefined) =>
  line && [line.fought, line.club, line.scoreA, line.scoreB, line.result];

const FORFEIT = { end_reason: 'forfeit', started_at: null, red_score: 7, blue_score: 0 };

describe('headToHeadOf', () => {
  it("counts fought bouts only: Martin 1, Dupont 1, and a forfeit in the list (1740's story)", () => {
    const { count: total, lines } = headToHeadOf([
      bout('2023', {}, { day: '2023-03-16' }),
      bout(
        '2024',
        { winner_registration_id: 'reg-b', red_score: 4, blue_score: 6 },
        { day: '2024-06-02' },
      ),
      bout('2025', FORFEIT, { day: '2025-03-14' }),
    ]);

    expect(total).toEqual(count({ meetings: 2, winsA: 1, winsB: 1 }));
    expect(lines.map((line) => line.matchId)).toEqual(['2025', '2024', '2023']);
    expect(lines.map(brief)).toEqual([
      [false, false, null, null, 'a'],
      [true, false, 4, 6, 'b'],
      [true, false, 7, 5, 'a'],
    ]);
  });

  it("lists club bouts with their score, and counts open Events only (1741's story)", () => {
    const club = Array.from({ length: 10 }, (_, i) => bout(`club-${i}`, {}, { kind: 'club' }));
    const { count: total, lines } = headToHeadOf([...club, bout('open-1'), bout('open-2')]);

    expect(total).toEqual(count({ meetings: 2, winsA: 2 }));
    expect(lines).toHaveLength(12);
    expect(brief(lines.find((line) => line.matchId === 'club-0'))).toEqual([true, true, 7, 5, 'a']);
  });

  const ONE: Array<[string, BoutBetween, unknown[], Partial<HeadToHeadCount>]> = [
    [
      'a forfeit after the start counts, with its score',
      bout('m', { ...FORFEIT, started_at: START }),
      [true, false, 7, 0, 'a'],
      { meetings: 1, winsA: 1 },
    ],
    [
      'a black card under way counts',
      bout('m', { end_reason: 'black_card', winner_registration_id: 'reg-b' }),
      [true, false, 7, 5, 'b'],
      { meetings: 1, winsB: 1 },
    ],
    [
      'a black card before the start does not',
      bout('m', { ...FORFEIT, end_reason: 'black_card' }),
      [false, false, null, null, 'a'],
      {},
    ],
    [
      'a corrected result counts for its recorded winner, on the lower score, started or not',
      bout('m', { end_reason: 'override', started_at: null, winner_registration_id: 'reg-b' }),
      [true, false, 7, 5, 'b'],
      { meetings: 1, winsB: 1 },
    ],
    [
      'a result typed from paper, never started, counts',
      bout('m', { started_at: null }),
      [true, false, 7, 5, 'a'],
      { meetings: 1, winsA: 1 },
    ],
    [
      'no winner is a draw, whatever the scores',
      bout('m', { winner_registration_id: null }),
      [true, false, 7, 5, 'draw'],
      { meetings: 1, draws: 1 },
    ],
    [
      'the doubles limit is a loss for both, and a meeting',
      bout('m', {
        winner_registration_id: null,
        end_reason: 'max_doubles',
        red_score: 0,
        blue_score: 0,
      }),
      [true, false, 0, 0, 'double_loss'],
      { meetings: 1, doubleLosses: 1 },
    ],
    [
      'a club bout that is a forfeit has both marks',
      bout('m', FORFEIT, { kind: 'club' }),
      [false, true, null, null, 'a'],
      {},
    ],
    [
      'A in blue: the scores and the win are still his',
      bout('m', { red_score: 5, blue_score: 7 }, { sideOfA: 'blue' }),
      [true, false, 7, 5, 'a'],
      { meetings: 1, winsA: 1 },
    ],
    [
      'A in blue, beaten',
      bout('m', { winner_registration_id: 'reg-b' }, { sideOfA: 'blue' }),
      [true, false, 5, 7, 'b'],
      { meetings: 1, winsB: 1 },
    ],
  ];
  it.each(ONE)('%s', (_title, between, line, total) => {
    const answer = headToHeadOf([between]);
    expect(brief(answer.lines[0])).toEqual(line);
    expect(answer.count).toEqual(count(total));
  });

  it('carries what a line shows and where it leads', () => {
    expect(headToHeadOf([bout('m-1')]).lines[0]).toEqual({
      matchId: 'm-1',
      eventSlug: 'fal',
      eventName: 'FAL',
      eventDate: '2025-03-14',
      tournamentName: 'Longsword Open',
      weapon: 'longsword',
      fought: true,
      club: false,
      scoreA: 7,
      scoreB: 5,
      result: 'a',
    });
  });

  it('orders by the Event day, then by the moment, compared as instants', () => {
    const at = (started_at: string | null, over = {}) => ({ started_at, ...over });
    const { lines } = headToHeadOf([
      bout('older Event, later bout', at('2025-06-01T09:00:00+00:00'), { day: '2024-01-01' }),
      bout('first', at('2025-03-14T09:00:00+00:00')),
      // As text, `.5+00:00` sorts before `+00:00`; as an instant it is later.
      bout('half a second later', at('2025-03-14T09:00:00.5+00:00')),
      bout('planned at noon', at(null, { scheduled_at: '2025-03-14T12:00:00+00:00' })),
      bout(
        'made at eight, never planned',
        at(null, { scheduled_at: null, created_at: '2025-03-14T08:00:00+00:00' }),
      ),
    ]);

    expect(lines.map((line) => line.matchId)).toEqual([
      'planned at noon',
      'half a second later',
      'first',
      'made at eight, never planned',
      'older Event, later bout',
    ]);
  });

  it('no bout is no line and no meeting', () => {
    expect(headToHeadOf([])).toEqual({ count: count({}), lines: [] });
  });
});
