/**
 * "Who starts?" on the tablet (slice 2b, call 7): what the dialog asks is read from the tablet at
 * the tap, Confirm writes the line-up rows and THEN the Start (or "Start round N"), and Cancel
 * writes nothing. All of it with no network. The bout's screen is pinned as text at the end (the
 * pad has no React test setup); the round hook is drawn once on the server renderer.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { bestOfPlan } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { FORMAT } from '../offline/pad-series.fixtures';
import { queueLineup } from '../offline/lineup-queue';
import { enqueue } from '../offline/outbox';
import { queuePress, queueRoundPress } from '../offline/press-queue';
import type { WhoStartsOccasion, WhoStartsQuestion } from '../lib/fighter-picker';
import { answerThen, askThen } from './useFighterPicker';
import { usePadRounds } from './usePadRounds';
import { ROUND_2, START, TEAM_BOUT, lineupRow, questionOnly } from './who-starts.fixtures';

const BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT, networkStatus: 'offline' });
const pressRound2 = () =>
  queueRoundPress({ matchId: 'm1', action: 'advance', round: 2, bout: BOUT });

/** The bout's queue, in its order: `lineup team-lyon 1 1 slot-anna`, `press start`. */
async function queue(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) =>
    row.kind === 'lineup'
      ? `lineup ${row.lineup?.teamId} ${row.lineup?.turn} ${row.lineup?.position} ${row.lineup?.teamSlotId}`
      : `${row.kind} ${row.pressAction ?? row.roundAction}`,
  );
}

/** Asks as the screen does; returns the question the dialog opened, or null when none opened. */
async function ask(
  occasion: WhoStartsOccasion,
  proceed: () => Promise<unknown>,
  match = TEAM_BOUT,
): Promise<WhoStartsQuestion | null> {
  let opened: WhoStartsQuestion | null = null;
  await askThen(
    match,
    occasion,
    proceed,
    questionOnly((question) => {
      opened = question;
    }),
  );
  return opened;
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear()]);
  // No network: any request fails the test.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Start of a team bout', () => {
  it('Confirm writes the line-up rows, then the Start, with no network', async () => {
    const question = await ask(START, pressStart);
    expect(await queue(), 'nothing is written while the dialog is up').toEqual([]);

    const written = await answerThen(
      TEAM_BOUT,
      question!,
      { red: 'reserve-slot-chloe', blue: 'seat-1' },
      pressStart,
      null,
    );

    expect(written).toBe('saved');
    expect(await queue()).toEqual([
      'lineup team-lyon 1 1 slot-chloe',
      'lineup team-paris 1 1 slot-marc',
      'press start',
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  // Cancel itself is the hook's (`useFighterPicker.test.ts`): this file drives no React state.
  it('opening the question presses nothing and writes nothing', async () => {
    const proceed = vi.fn(pressStart);

    expect(await ask(START, proceed)).not.toBeNull();

    expect(proceed).not.toHaveBeenCalled();
    expect(await queue()).toEqual([]);
  });

  it('is not asked again once both sides have a line-up, kept or queued', async () => {
    await keepList('m1', 'lineups', [lineupRow()]);
    await queueLineup({
      matchId: 'm1',
      bout: BOUT,
      teamIds: ['team-lyon', 'team-paris'],
      pick: {
        teamId: 'team-paris',
        teamName: 'Paris',
        position: 1,
        teamSlotId: 'slot-marc',
        name: 'Marc',
      },
    });

    expect(await ask(START, pressStart)).toBeNull();
    expect(await queue()).toEqual(['lineup team-paris 1 1 slot-marc', 'press start']);
  });

  it('a side with a line-up is left out; the other is asked', async () => {
    await keepList('m1', 'lineups', [lineupRow()]);

    const question = await ask(START, pressStart);

    expect(question?.sides.map((side) => side.corner)).toEqual(['blue']);
  });

  it('both sides unknown (a first open whose summary failed): the Start is written at once', async () => {
    const unknown = { ...TEAM_BOUT, redTeam: 'unknown' as const, blueTeam: 'unknown' as const };

    expect(await ask(START, pressStart, unknown)).toBeNull();
    expect(await queue()).toEqual(['press start']);
  });

  it('an individual bout reads nothing and writes the Start at once', async () => {
    const individual = { ...TEAM_BOUT, redTeamId: null, blueTeamId: null };
    const read = vi.spyOn(db, 'transaction');

    const opened = await ask(START, pressStart, { ...individual, redTeam: null, blueTeam: null });

    expect(opened).toBeNull();
    // Closing E Minor 1: no read of any shape (`readStandingRows` opens its own); the one
    // transaction is the Start's own write. A read that threw would leave the Start unpressed.
    expect(read.mock.calls.map(([mode]) => mode)).toEqual(['rw']);
    expect(await queue()).toEqual(['press start']);
  });

  it('a tablet that cannot write the line-up writes no Start', async () => {
    const question = await ask(START, pressStart);
    vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('the store is full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const proceed = vi.fn(pressStart);

    const written = await answerThen(
      TEAM_BOUT,
      question!,
      { red: 'seat-1', blue: 'seat-1' },
      proceed,
      null,
    );

    expect(written).toBe('not_saved');
    expect(proceed).not.toHaveBeenCalled();
  });
});

describe('"Start round 2" (ruling 1186)', () => {
  it('opens pre-filled with who is on; the same Fighter writes no row', async () => {
    await keepList('m1', 'lineups', [
      lineupRow(),
      lineupRow({ id: 'lu-2', teamId: 'team-paris', teamSlotId: 'slot-marc', name: 'Marc' }),
    ]);

    const question = await ask(ROUND_2, pressRound2);
    expect(question?.sides.map((side) => side.chosen)).toEqual(['seat-1', 'seat-1']);

    await answerThen(TEAM_BOUT, question!, { red: 'seat-1', blue: 'seat-1' }, pressRound2, null);

    expect(await queue()).toEqual(['round advance']);
  });

  it('another Fighter writes a new turn, before the round press', async () => {
    await keepList('m1', 'lineups', [lineupRow()]);

    const question = await ask(ROUND_2, pressRound2);
    await answerThen(TEAM_BOUT, question!, { red: 'seat-2', blue: 'seat-1' }, pressRound2, null);

    expect(await queue()).toEqual([
      'lineup team-lyon 2 2 slot-ben',
      'lineup team-paris 1 1 slot-marc',
      'round advance',
    ]);
  });

  // Ruling 1202: the relay was started on a pad of before 2b; round 2 comes with no line-up.
  it('a bout with no line-up opens empty; Confirm waits for a pick; the pick writes turn 1', async () => {
    const question = await ask(ROUND_2, pressRound2);
    expect(question?.sides.map((side) => side.chosen)).toEqual([null, null]);

    const proceed = vi.fn(pressRound2);
    const empty = await answerThen(TEAM_BOUT, question!, { red: null, blue: null }, proceed, null);
    expect(empty).toBe('unanswered');
    expect(proceed).not.toHaveBeenCalled();
    expect(await queue()).toEqual([]);

    await answerThen(
      TEAM_BOUT,
      question!,
      { red: 'reserve-slot-chloe', blue: 'seat-1' },
      pressRound2,
      null,
    );
    expect(await queue()).toEqual([
      'lineup team-lyon 1 1 slot-chloe',
      'lineup team-paris 1 1 slot-marc',
      'round advance',
    ]);
  });
});

// T10 fix round. Round 1 ends; at that halt "Change fighter" puts Ben (2) on for Anna (1). A pick
// at "Start round 2" with no run and no entry since rewrites Ben's change (rulings 1187, 1226), so
// the Fighter who leaves is Anna: a Reserve takes Anna's number, the same rule as "Change fighter".
describe('"Start round 2" after a change of fighter at the halt', () => {
  const benAtTheHalt = () =>
    queueLineup({
      matchId: 'm1',
      bout: BOUT,
      teamIds: ['team-lyon', 'team-paris'],
      pick: {
        teamId: 'team-lyon',
        teamName: 'Lyon',
        position: 2,
        teamSlotId: 'slot-ben',
        name: 'Ben',
      },
    });
  const lyonChanges = async () =>
    (await db.outbox.orderBy('id').toArray()).flatMap((row) =>
      row.lineup?.teamId === 'team-lyon' ? [row] : [],
    );
  const chloeAtRound2 = async () => {
    const question = await ask(ROUND_2, pressRound2);
    expect(question?.sides[0]?.chosen, 'pre-filled with who is on now').toBe('seat-2');
    await answerThen(
      TEAM_BOUT,
      question!,
      { red: 'reserve-slot-chloe', blue: 'seat-1' },
      pressRound2,
      null,
    );
    return lyonChanges();
  };
  const marc = lineupRow({
    id: 'lu-m',
    teamId: 'team-paris',
    teamSlotId: 'slot-marc',
    name: 'Marc',
  });

  it('Chloé rewrites Ben’s change and takes Anna’s number 1', async () => {
    await keepList('m1', 'lineups', [lineupRow(), marc]);
    await pressStart();
    await benAtTheHalt();

    const [ben, chloe] = await chloeAtRound2();
    expect(chloe?.lineup).toMatchObject({
      turn: 2,
      position: 1,
      teamSlotId: 'slot-chloe',
      rewrites: ben?.clientUuid,
    });
  });

  it('a hit since Ben came on: a new turn, Chloé takes Ben’s 2 (ruling 1191)', async () => {
    await keepList('m1', 'lineups', [lineupRow(), marc]);
    await pressStart();
    await benAtTheHalt();
    await enqueue({
      clientUuid: crypto.randomUUID(),
      matchId: 'm1',
      sequence: 1,
      type: 'clean',
      occurredAt: new Date(Date.now() + 1000).toISOString(),
      firstStrikerColor: 'red',
      firstStrikeValue: 2,
      bout: BOUT,
    });

    const [, chloe] = await chloeAtRound2();
    expect(chloe?.lineup).toMatchObject({ turn: 3, position: 2, rewrites: null });
  });

  it('ruling 1282: Chloé, who took 3 earlier in the Match, keeps 3', async () => {
    const chloeAsThree = { id: 'lu-2', turn: 2, position: 3, teamSlotId: 'slot-chloe' };
    const annaBack = { id: 'lu-3', turn: 3, occurredAt: '2026-12-02T10:02:00.000Z' };
    await keepList('m1', 'lineups', [
      lineupRow(),
      lineupRow({ ...chloeAsThree, name: 'Chloé', occurredAt: '2026-12-02T10:01:00.000Z' }),
      lineupRow(annaBack),
      marc,
    ]);
    await pressStart();
    await benAtTheHalt();

    const [ben, chloe] = await chloeAtRound2();
    expect(chloe?.lineup).toMatchObject({ turn: 4, position: 3, rewrites: ben?.clientUuid });
  });
});

describe('the screens', () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, '..', ...path), 'utf8');
  const view = read('components', 'MatchView.tsx');

  it('the Start asks on every path that presses it, the resume warning’s forced one too', () => {
    // Below the resume guard (a forced Start comes back with `force`) and above the line that
    // presses: the two lines `clock-on-tablet.screens.test.ts` pins stay together. Slice 3a: the
    // Resume asks "Swap due" between the Start and the reopen line, below the guard too.
    expect(view).toMatch(
      /setPendingResume\(action\);\s+return;\s+\}\s+if \(action === 'start'\)\s+return askWhoStarts\(startOccasion\(plan, 1, false\), \(\) => pressLatest\.current\(action\)\);\s+if \(action === 'resume'\) return askSwap\(\(\) => pressLatest\.current\(action\)\);\s+if \(action === 'reopen' \|\| action === 'reset_clock'\) await askServerClock\(action\);/,
    );
  });

  // T5 review Minor 2: the Start confirmed online after a tap offline is pressed as online. The
  // press read the network and the rules of the render of the tap, not of the Confirm.
  // Closing C Minor 2: a layout effect, as the Space listener's, so a key pressed before this
  // render's passive effects run cannot press with the render before's network and rules.
  it('Confirm presses with the screen as it is at Confirm, not as it was at the tap', () => {
    expect(view).toMatch(
      /const pressLatest = useRef\(pressClock\);\s+useLayoutEffect\(\(\) => \{\s+pressLatest\.current = pressClock;\s+\}, \[pressClock\]\);/,
    );
    expect(view).not.toContain('() => pressClock(action)');
    expect(view).toContain('const whoStarts = useFighterPicker({');
    expect(view).toContain('const askWhoStarts = whoStarts.ask;');
    expect(view).toContain('<WhoStartsDialog picker={whoStarts} />');
  });

  // Closing C Minor 3: the clock buttons' own busy path, from Confirm until the press is written.
  it('the clock buttons stay busy while a Confirm writes', () => {
    expect(view).toContain('clockLoading={clockLoading || whoStarts.pressing}');
  });

  it('the round hook is handed the same ask, and the round break still calls the hook', () => {
    expect(view).toMatch(/const rounds = usePadRounds\(\{\s+askWhoStarts,/);
    expect(view).toContain('onStart={rounds.startNextRound}');
  });
});

describe('"Start round N" in the round hook', () => {
  it('asks who starts round 2; the round press is written only by the answer', async () => {
    let start: (() => void) | undefined;
    const asks: Array<[WhoStartsOccasion, () => Promise<unknown> | void]> = [];
    function Probe() {
      const rounds = usePadRounds({
        askWhoStarts: (occasion, proceed) => {
          asks.push([occasion, proceed]);
          return Promise.resolve();
        },
        plan: bestOfPlan(3),
        match: { ...TEAM_BOUT, bestOf: 3, currentRound: 1 },
        matchFormat: FORMAT,
        afterblowMode: 'full',
        scoring: {
          activeExchanges: [],
          activeCorrections: [],
          activePenalties: [],
          pendingExchanges: [],
          pendingCorrections: [],
          pendingPenalties: [],
          queuedRoundPresses: [],
        },
        clockState: null,
        held: false,
        syncEngine: null,
        pressed: () => undefined,
        setError: () => undefined,
        readBout: () => undefined,
        t: (key) => key,
      });
      start = rounds.startNextRound;
      return null;
    }
    renderToStaticMarkup(createElement(Probe));

    start!();

    expect(asks.map(([occasion]) => occasion)).toEqual([{ kind: 'round', round: 2 }]);
    expect(await queue()).toEqual([]);
    await asks[0]![1]();
    expect(await queue()).toEqual(['round advance']);
  });
});
