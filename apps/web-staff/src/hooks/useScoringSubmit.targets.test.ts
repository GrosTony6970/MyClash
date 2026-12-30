/**
 * A hit goes with the names its button showed (rulings 2051 and 2053), from the tap to the body the
 * server reads. A button with no name adds no key: TF_v1's hits post what they always posted.
 *
 * The pad has no React test setup: React's hooks are stood in for here, so the hook's own submit
 * runs and writes its row.
 */
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { SyncEngine } from '../offline/sync';
import { clearAll } from '../offline/sync.lineup.fixtures';
import { API_URL, BOUT, mockServer } from '../offline/sync.press.fixtures';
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

const scoring = () =>
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React is stood in for: a plain call
  useScoringSubmit({
    matchId: 'm1',
    nextSequence: 1,
    clockTimeMs: null,
    bout: BOUT,
    round: 1,
    sides: { red: null, blue: null },
    syncEngine: null,
  });

/** The body the server reads of the one hit `tap` makes. */
async function sentBy(tap: (pad: ReturnType<typeof scoring>) => void) {
  tap(scoring());
  await vi.waitFor(async () => expect(await db.outbox.count()).toBe(1));
  const { bodies } = mockServer();
  await new SyncEngine(API_URL).drain();
  expect(bodies).toHaveLength(1);
  return bodies[0] as Record<string, unknown>;
}
const clean = (label: string) => ({ label, value: 3, visible: true });
const afterblow = (label: string, defenderLabel: string) => ({
  label,
  defenderLabel,
  attackerPts: 3,
  defenderPts: 1,
  visible: true,
});

it('a clean hit names its target', async () => {
  const body = await sentBy((pad) => pad.submitClean('red', clean('Head')));
  expect(body).toMatchObject({ firstStrikeValue: 3, firstStrikeTarget: 'Head' });
  expect(body).not.toHaveProperty('afterblowTarget');
});

it('an afterblow names both', async () => {
  const body = await sentBy((pad) => pad.submitAfterblow('red', afterblow('Head', 'Limb')));
  expect(body).toMatchObject({ firstStrikeTarget: 'Head', afterblowTarget: 'Limb' });
});

it('a button with no name adds no key', async () => {
  const body = await sentBy((pad) => pad.submitAfterblow('red', afterblow('', '')));
  expect(body).not.toHaveProperty('firstStrikeTarget');
  expect(body).not.toHaveProperty('afterblowTarget');
});
