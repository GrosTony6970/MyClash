/**
 * The bout screen's hit takes who is on at the tap (slice 2b, call 6): the screen hands the store
 * the bout's two teams, and the store reads who is on for each. The screen never hands a stamp.
 *
 * The pad has no React test setup: React's hooks are stood in for here, so the hook's own submit
 * runs and writes its row.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { addLineup, clearAll, LYON, PARIS } from '../offline/sync.lineup.fixtures';
import { BOUT } from '../offline/sync.press.fixtures';
import { useScoringSubmit } from './useScoringSubmit';

vi.mock('react', () => ({
  useState: <T>(first: T) => [first, () => undefined],
  useRef: <T>(current: T) => ({ current }),
  useMemo: (make: () => unknown) => make(),
  useEffect: (effect: () => void) => {
    effect();
  },
  useCallback: <T>(fn: T) => fn,
}));

beforeEach(clearAll);

const scoring = (sides: { red: string | null; blue: string | null }) =>
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React is stood in for: a plain call
  useScoringSubmit({
    matchId: 'm1',
    nextSequence: 1,
    clockTimeMs: null,
    bout: BOUT,
    round: 1,
    sides,
    syncEngine: null,
  });

describe('a hit of the bout screen', () => {
  it('names who is on for each team of the bout', async () => {
    await addLineup();

    scoring({ red: LYON, blue: PARIS }).submitClean('red', {
      label: '+1',
      value: 1,
      visible: true,
    });

    await vi.waitFor(async () => expect(await db.outbox.count()).toBe(2));
    const hit = (await db.outbox.toArray()).find((row) => row.kind === undefined)!;
    expect(hit.redStamp).toEqual({ teamSlotId: 'slot-anna', position: 1 });
    expect(hit).not.toHaveProperty('blueStamp');
  });

  it('is handed the bout’s two teams by the bout screen', () => {
    const view = readFileSync(join(__dirname, '..', 'components', 'MatchView.tsx'), 'utf8');
    expect(view).toMatch(
      /useScoringSubmit\(\{[^}]*sides: \{ red: match\.redTeamId \?\? null, blue: match\.blueTeamId \?\? null \},/,
    );
  });
});
