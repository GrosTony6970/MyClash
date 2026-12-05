/**
 * One "next" with a declared Order (slice 5, call 11; risk 1 of the recon): the pad's "Change
 * fighter" (`questionOf`, its pre-chosen entry) and the hall TV's "next" (`nextOnTv`, from the BUILT
 * `@myclash/ui/team-show` dist, as the TV gets it) name the same Fighter on the same rows and pair.
 * `packages/ui` cannot import the pad, so the check lives here, as `survivor-on-tv.parity.test.ts`.
 */
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, DeclaredOrders, LineupRow, OnPiste } from '@myclash/types/lineups';
import type { ExchangeRow } from '@myclash/ui';
import { nextOnTv, type TvBout } from '@myclash/ui/team-show';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT, lineupRow } from '../hooks/who-starts.fixtures';
import { questionOf, type PickerCorner } from './fighter-picker';

/** Lyon (red): Anna 1, Ben 2, Chloé 3, Dan a Reserve. Paris (blue): Marc 1, Nils 2, Olga 3. */
const LYON: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
    { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
    { teamSlotId: 'slot-chloe', position: 3, name: 'Chloé' },
    { teamSlotId: 'slot-dan', position: null, name: 'Dan' },
  ],
};
const PARIS: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 'slot-marc', position: 1, name: 'Marc' },
    { teamSlotId: 'slot-nils', position: 2, name: 'Nils' },
    { teamSlotId: 'slot-olga', position: 3, name: 'Olga' },
  ],
};

const places = (...named: [number, string][]) =>
  named.map(([position, teamSlotId]) => ({ position, teamSlotId, name: null, removed: false }));

/** Lyon declares 3, 1, 2 with Dan at 2; Paris 3, 1, 2. */
const PAIR: DeclaredOrders = {
  clientUuid: 'pair-1',
  recordedAt: '2026-12-05T09:58:00.000Z',
  teams: [
    { teamId: 'team-lyon', places: places([3, 'slot-chloe'], [1, 'slot-anna'], [2, 'slot-dan']) },
    { teamId: 'team-paris', places: places([3, 'slot-olga'], [1, 'slot-marc'], [2, 'slot-nils']) },
  ],
};

const PAD: MatchInfo = { ...TEAM_BOUT, status: 'paused', redTeam: LYON, blueTeam: PARIS };

const OWN_5: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamSwap: { count: 'points', every: 5, who: 'own' },
};

const tvOf = (lineups: LineupRow[], orders: DeclaredOrders, matchFormat = OWN_5): TvBout => ({
  matchFormat,
  phaseType: 'pool',
  matchNumberLabel: 'P1',
  currentRound: 1,
  bestOf: 1,
  redSideId: 'team-lyon',
  blueSideId: 'team-paris',
  redTeam: LYON,
  blueTeam: PARIS,
  lineups,
  orders,
});

let turn = 0;
const on = (teamId: string, position: number, teamSlotId: string) => {
  turn += 1;
  const at = `2026-12-05T10:00:${String(turn).padStart(2, '0')}.000Z`;
  return lineupRow({ id: `lu-${turn}`, teamId, turn, position, teamSlotId, occurredAt: at });
};

/** Lyon's number 2 took 5 points: survivor uses it up. */
const LYON_2_TOOK_5: ExchangeRow = {
  id: 'x1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-05T10:01:00.000Z',
  round_number: 1,
  red_score_delta: 0,
  blue_score_delta: 5,
  red_position: 2,
  blue_position: 1,
};

/**
 * The pad's pre-chosen Fighter on `corner`, as a Slot row id, or the seat of an empty number.
 * `redUsedUp`: Lyon's numbers survivor used up, as the pad's `usedUpOf` gives them.
 */
function padNext(
  rows: LineupRow[],
  corner: PickerCorner,
  pair: DeclaredOrders,
  redUsedUp: number[],
  pad: MatchInfo = PAD,
) {
  const occasion = { kind: 'change' as const, corner, usedUp: { red: redUsedUp, blue: [] } };
  const side = questionOf(pad, rows, occasion, {}, pair)?.sides[0];
  const entry = side?.entries.find((one) => one.key === side.chosen);
  return entry ? (entry.teamSlotId ?? `seat-${entry.seat}`) : null;
}

const tvNext = (next: OnPiste | null) =>
  next === null ? null : (next.teamSlotId ?? `seat-${next.position}`);

describe('"next" with an Order: the pad and the TV name the same Fighter', () => {
  const ANNA_MARC = () => [on('team-lyon', 1, 'slot-anna'), on('team-paris', 1, 'slot-marc')];

  it('Anna on: Dan, declared at 2; Marc on: Nils', () => {
    const rows = ANNA_MARC();
    const tv = tvOf(rows, PAIR, DEFAULT_MATCH_FORMAT_CONFIG);
    expect(padNext(rows, 'red', PAIR, [])).toBe('slot-dan');
    expect(tvNext(nextOnTv(tv, [], 'red'))).toBe('slot-dan');
    expect(padNext(rows, 'blue', PAIR, [])).toBe('slot-nils');
    expect(tvNext(nextOnTv(tv, [], 'blue'))).toBe('slot-nils');
  });

  it('an Order that is no turn of the Slot order: Paris 2, 1, 3, Marc on → Olga on both', () => {
    const rows = ANNA_MARC();
    const paris = places([2, 'slot-nils'], [1, 'slot-marc'], [3, 'slot-olga']);
    const pair = { ...PAIR, teams: [PAIR.teams[0]!, { teamId: 'team-paris', places: paris }] };
    expect(padNext(rows, 'blue', pair, [])).toBe('slot-olga');
    expect(tvNext(nextOnTv(tvOf(rows, pair, DEFAULT_MATCH_FORMAT_CONFIG), [], 'blue'))).toBe(
      'slot-olga',
    );
  });

  it('under survivor, number 2 used up: Chloé on both (the Order’s next place)', () => {
    const rows = ANNA_MARC();
    const tv = tvOf(rows, PAIR);
    expect(padNext(rows, 'red', PAIR, [2])).toBe('slot-chloe');
    expect(tvNext(nextOnTv(tv, [LYON_2_TOOK_5], 'red'))).toBe('slot-chloe');
    // Not a skip of nothing: with 2 still fresh, both name Dan.
    expect(tvNext(nextOnTv(tv, [], 'red'))).toBe('slot-dan');
  });

  it('under survivor on 4 Slots, the skip follows the Order: Ben on, 4 used up → Anna on both', () => {
    // Lyon with Eva at 4 declares 2, 4, 1, 3. Past Ben (2) the Order skips the used-up 4 to Anna
    // (1); the Slot order would give Chloé (3). With 3 Slots the two never differ after one skip.
    const lyon4: BoutTeam = {
      size: 4,
      members: [...LYON.members, { teamSlotId: 'slot-eva', position: 4, name: 'Eva' }],
    };
    const lyonOrder = places([2, 'slot-ben'], [4, 'slot-eva'], [1, 'slot-anna'], [3, 'slot-chloe']);
    const pair = { ...PAIR, teams: [{ teamId: 'team-lyon', places: lyonOrder }, PAIR.teams[1]!] };
    const rows = [on('team-lyon', 2, 'slot-ben'), on('team-paris', 1, 'slot-marc')];
    const tv: TvBout = { ...tvOf(rows, pair), redTeam: lyon4 };
    const lyon4Took5: ExchangeRow = { ...LYON_2_TOOK_5, red_position: 4 };
    const pad = { ...PAD, redTeam: lyon4 };
    expect(padNext(rows, 'red', pair, [4], pad)).toBe('slot-anna');
    expect(tvNext(nextOnTv(tv, [lyon4Took5], 'red'))).toBe('slot-anna');
    // Not a skip of nothing: with 4 still fresh, both name Eva.
    expect(padNext(rows, 'red', pair, [], pad)).toBe('slot-eva');
    expect(tvNext(nextOnTv(tv, [], 'red'))).toBe('slot-eva');
  });

  // Pins the `firstNumberOf` guard. The Order and the Slot order agree here; the next case differs.
  it('Dan took 1 for Anna, then the pair declared him at 2: Ben on both, never Dan twice', () => {
    const rows = [...ANNA_MARC(), on('team-lyon', 1, 'slot-dan')];
    const tv = tvOf(rows, PAIR, DEFAULT_MATCH_FORMAT_CONFIG);
    expect(padNext(rows, 'red', PAIR, [])).toBe('slot-ben');
    expect(tvNext(nextOnTv(tv, [], 'red'))).toBe('slot-ben');
  });

  it('Dan took 1 for Anna, then Lyon declared 1, 3, 2 with Dan at 3: Chloé on both', () => {
    // The Order sends 1 to 3 (the Slot order: to 2, Ben); Dan holds 1, so 3 goes to its Slot.
    const lyonOrder = places([1, 'slot-anna'], [3, 'slot-dan'], [2, 'slot-ben']);
    const pair = { ...PAIR, teams: [{ teamId: 'team-lyon', places: lyonOrder }, PAIR.teams[1]!] };
    const rows = [...ANNA_MARC(), on('team-lyon', 1, 'slot-dan')];
    const tv = tvOf(rows, pair, DEFAULT_MATCH_FORMAT_CONFIG);
    expect(padNext(rows, 'red', pair, [])).toBe('slot-chloe');
    expect(tvNext(nextOnTv(tv, [], 'red'))).toBe('slot-chloe');
  });
});
