// @vitest-environment jsdom
/**
 * "Duel lost" in the tablet's queue, with no network (slice 6 B4; race 6b-7; call 11; correction
 * 22), through the screen's own hooks (`useFighterPicker`, `useDuelLost`): "Duel lost: no Fighter"
 * at a duel's Start queues the present side's row, then the Start or the advance (the press the
 * question was asked with: one Start path), and only then the "End round" that names who lost, on
 * 0–0 (ruling 1310: a duel never fought has no hit). The server ends only an open round, so that
 * order is the one it needs. At a halt, "Duel lost" queues one "End round" and nothing else.
 *
 * Lyon: Anna 1, Ben 2, Chloé 3, Dan a Reserve. Nantes (blue): Emma 1, Farid 2, seat 3 empty.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import {
  click,
  dialog,
  dialogs,
  draw,
  screen,
  unmount,
  until,
} from '../components/blind-dialog.fixtures';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { padSeries } from '../offline/pad-series';
import { ROUND_1, bout as roundsOf, hit } from '../offline/pad-series.fixtures';
import { queuePress, queueRoundPress } from '../offline/press-queue';
import { BLIND, BOUT_WORDS } from './blind-orders.fixtures';
import { lineupRow } from './who-starts.fixtures';
import type { AskOccasion } from './fighter-picker-taps';

const NANTES: MatchInfo = {
  ...BLIND,
  blindLineUp: false,
  blueTeam: {
    size: 3,
    members: [
      { teamSlotId: 'slot-emma', position: 1, name: 'Emma' },
      { teamSlotId: 'slot-farid', position: 2, name: 'Farid' },
    ],
  },
};

/** The Start as the screen presses it: the copy of the rules on screen, and no network. */
const pressStart = () =>
  queuePress({
    matchId: 'm1',
    action: 'start',
    bout: BOUT_WORDS,
    rulesId: 'copy-1',
    networkStatus: 'offline',
  });
const pressDuel3 = () =>
  queueRoundPress({ matchId: 'm1', action: 'advance', round: 3, bout: BOUT_WORDS });

/** The bout's queue, in id order. */
async function queue(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) => {
    if (row.kind === 'lineup') {
      const { teamId, teamSlotId, duel } = row.lineup!;
      return `lineup ${teamId} ${teamSlotId} duel ${duel ?? '-'}`;
    }
    if (row.kind === 'press') return `press ${row.pressAction}`;
    const loss = row.lost ? ` lost ${row.lost} ${JSON.stringify(row.endScore)}` : '';
    return `round ${row.roundAction} ${row.round}${loss}`;
  });
}

async function noFighterAt(occasion: AskOccasion, proceed: () => Promise<unknown>) {
  await act(async () => screen.picker!.ask(occasion, proceed));
  await until(() => dialogs() > 0, 'a dialog opens');
  await act(async () =>
    dialog()!
      .querySelector<HTMLButtonElement>('[data-testid="no-fighter"][data-corner="blue"]')!
      .click(),
  );
  await click('Confirm');
  await until(() => !screen.picker!.pressing && dialogs() === 0, 'the writes end');
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear(), db.synced.clear()]);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(async () => {
  await unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('"Duel lost: no Fighter", with no network', () => {
  it('Nantes has nobody for duel 3: Lyon’s row, the advance to 3, then the loss, in that order', async () => {
    await keepList('m1', 'lineups', [
      lineupRow({ duel: 1 }),
      lineupRow({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: 2 }),
      lineupRow({
        id: 'lu-3',
        teamId: 'team-paris',
        teamSlotId: 'slot-emma',
        name: 'Emma',
        duel: 1,
      }),
      lineupRow({
        id: 'lu-4',
        teamId: 'team-paris',
        turn: 2,
        position: 2,
        teamSlotId: 'slot-farid',
        name: 'Farid',
        duel: 2,
      }),
    ]);
    await draw({ ...NANTES, status: 'paused' });

    await noFighterAt({ kind: 'duel', duel: 3, rounds: 3 }, pressDuel3);

    expect(await queue()).toEqual([
      'lineup team-lyon slot-chloe duel 3',
      'round advance 3',
      'round end 3 lost blue {"red":0,"blue":0}',
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('duel 1: Lyon’s row, the one Start (its copy and its network), then the loss', async () => {
    await draw({ ...NANTES, status: 'scheduled' });

    await noFighterAt({ kind: 'duel', duel: 1, rounds: 3 }, pressStart);

    expect(await queue()).toEqual([
      'lineup team-lyon slot-anna duel 1',
      'press start',
      'round end 1 lost blue {"red":0,"blue":0}',
    ]);
    const starts = (await db.outbox.toArray()).filter((row) => row.pressAction === 'start');
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ startNetwork: 'none', startedUnder: { rulesId: 'copy-1' } });
  });
});

describe('"Duel lost" at a halt', () => {
  it('queues one "End round" of the open duel, on the board, and no Start', async () => {
    await draw({ ...NANTES, status: 'paused' });
    // Duel 2 open at 3–3 on the tablet.
    const series = padSeries(
      roundsOf({
        server: { ...ROUND_1, currentRound: 2 },
        queued: [hit('red', 3, 2), hit('blue', 3, 2)],
      }),
    );

    await act(async () => screen.duelLost!.loseAtHalt('red', series));

    expect(await queue()).toEqual(['round end 2 lost red {"red":3,"blue":3}']);
  });
});
