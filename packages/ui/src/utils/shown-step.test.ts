import { describe, expect, it } from 'vitest';
import type { DisplayMatch } from '../types/match-events';
import { advanceScreen, NOTHING_DRAWN, shownStepOf, type ScreenMemory } from './shown-step';

/** The final of a Tournament, presented at step 2, as `GET matches/:id/display` sends it. */
const FINAL: DisplayMatch = {
  id: 'final',
  status: 'scheduled',
  matchNumberLabel: null,
  redScore: 0,
  blueScore: 0,
  redSideId: 'reg-anna',
  blueSideId: 'reg-chloe',
  winnerSideId: null,
  redFighterName: 'Anna Verdier',
  blueFighterName: 'Chloé Marchand',
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  presentable: true,
  presentationStep: 2,
  bronzeBout: false,
};

describe('shownStepOf', () => {
  it('is the step of a presentable bout that waits for its start', () => {
    expect(shownStepOf(FINAL, 'idle')).toBe(2);
  });

  it('is nothing when no step is set, or the API is older than the field', () => {
    expect(shownStepOf({ ...FINAL, presentationStep: null }, 'idle')).toBeNull();
    expect(shownStepOf({ ...FINAL, presentationStep: undefined }, 'idle')).toBeNull();
    expect(shownStepOf({ ...FINAL, presentable: undefined }, 'idle')).toBeNull();
  });

  // Review Focus 5: the organiser turned the setting off, and the step is still on the row. A locked
  // bout says the same.
  it('is nothing on a bout that cannot be presented, whatever its step says', () => {
    expect(shownStepOf({ ...FINAL, presentable: false }, 'idle')).toBeNull();
  });

  it.each(['running', 'paused', 'completed', 'voided'] as const)(
    'is nothing on a %s bout',
    (status) => {
      expect(shownStepOf({ ...FINAL, status }, 'idle')).toBeNull();
    },
  );

  // The clock is another request than the bout: as soon as one of the two says "started", the
  // scoreboard is back (ruling 1829).
  it.each(['running', 'halted', 'ended'] as const)(
    'is nothing as soon as the clock is %s, though the bout still says scheduled',
    (clock) => {
      expect(shownStepOf(FINAL, clock)).toBeNull();
    },
  );

  it('is nothing while a side waits for its Fighter', () => {
    expect(shownStepOf({ ...FINAL, redSideId: null }, 'idle')).toBeNull();
    expect(shownStepOf({ ...FINAL, blueSideId: null }, 'idle')).toBeNull();
  });

  // Ruling 1827. A roster that could not be read takes nothing away.
  it('is the step of a team bout too', () => {
    const team = { size: 3, members: [] };
    expect(shownStepOf({ ...FINAL, redTeam: team, blueTeam: team }, 'idle')).toBe(2);
    expect(shownStepOf({ ...FINAL, redTeam: 'unknown', blueTeam: 'unknown' }, 'idle')).toBe(2);
  });
});

/** Was this TV on, and up to date, just before this paint? Then a step that arrives may move. */
describe('advanceScreen', () => {
  const read = (): DisplayMatch => ({ ...FINAL });
  const paint = (
    memory: ScreenMemory,
    match: DisplayMatch | null,
    more: { stale?: boolean; joinsLive?: boolean } = {},
  ) => advanceScreen(memory, { match, stale: false, joinsLive: false, ...more });

  it('is not live at the first bout after a load', () => {
    expect(paint(paint(NOTHING_DRAWN, null), read()).live).toBe(false);
  });

  it('is live at the first bout of a scoreboard whose screen already drew something', () => {
    expect(paint(paint(NOTHING_DRAWN, null), read(), { joinsLive: true }).live).toBe(true);
  });

  it('is live at each read that follows, of the same bout or of another one', () => {
    const first = paint(NOTHING_DRAWN, read());
    const second = paint(first, read());
    expect(second.live).toBe(true);
    expect(paint(second, { ...read(), id: 'bronze' }).live).toBe(true);
  });

  it('keeps its answer between two reads, as the same object', () => {
    const match = read();
    const first = paint(NOTHING_DRAWN, match);
    expect(paint(first, match)).toBe(first);
  });

  // The live channel can be back before the read is: the chip is gone, and the old picture is still
  // up. The read that ends the gap is the one that must be still.
  it('is not live at the read that ends a gap, also when the channel came back before it', () => {
    const match = read();
    const gap = paint(paint(NOTHING_DRAWN, match), match, { stale: true });
    expect(paint(gap, read()).live).toBe(false);

    const channelIsBack = paint(gap, match);
    const landed = paint(channelIsBack, read(), { joinsLive: true });
    expect(landed.live).toBe(false);
    expect(paint(landed, read()).live).toBe(true);
  });
});
