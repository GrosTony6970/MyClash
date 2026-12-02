import type { OnPiste, OnPisteAnswer } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';

import type { DisplayMatch } from '../types/match-events';
import { keepOnPiste, type OnPisteMemory } from './on-piste-memory';

/**
 * Who is on, on the TV and the live board, when a read of the line-ups fails (slice 2b, call 10).
 * The payload then says 'unknown' for each team; the screen keeps the last name it knew for the
 * same bout and the same team on that side, and never takes a lost read for "nobody".
 */
const ANNA: OnPiste = { position: 1, teamSlotId: 'slot-anna', name: 'Anna', removed: false };
const BEN: OnPiste = { position: 2, teamSlotId: 'slot-ben', name: 'Ben', removed: false };

const bout = (red: OnPisteAnswer, over: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'running',
  matchNumberLabel: 'M1',
  redScore: 0,
  blueScore: 0,
  redSideId: 'team-lyon',
  blueSideId: 'team-paris',
  winnerSideId: null,
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  redColour: 'green',
  blueColour: 'violet',
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  redOnPiste: red,
  blueOnPiste: BEN,
  ...over,
});

const EMPTY: OnPisteMemory = { red: null, blue: null };

/** The red side the screen shows after each payload, in order, from an empty memory. */
function shownRed(...payloads: DisplayMatch[]): Array<OnPiste | null> {
  let memory = EMPTY;
  return payloads.map((payload) => {
    const kept = keepOnPiste(payload, memory);
    memory = kept.memory;
    return kept.match.redOnPiste;
  });
}

describe('who is on, after a failed read', () => {
  it("'unknown' after Anna keeps Anna", () => {
    expect(shownRed(bout(ANNA), bout('unknown'), bout('unknown'))).toEqual([ANNA, ANNA, ANNA]);
  });

  it('a later answer replaces the kept one', () => {
    expect(shownRed(bout(ANNA), bout('unknown'), bout(BEN))).toEqual([ANNA, ANNA, BEN]);
  });

  it("a first 'unknown' shows nothing", () => {
    expect(shownRed(bout('unknown'))).toEqual([null]);
  });

  it("'unknown' on another bout shows nothing: the TV moved on to the next bout", () => {
    expect(shownRed(bout(ANNA), bout('unknown', { id: 'm2' }))).toEqual([ANNA, null]);
  });

  it("'unknown' after a re-fill put another team on that side shows nothing", () => {
    const refilled = bout('unknown', { redSideId: 'team-nice', redFighterName: 'Nice Sabres' });

    expect(shownRed(bout(ANNA), refilled)).toEqual([ANNA, null]);
  });

  it("null after Anna (a reset) shows nothing, and an 'unknown' after it still nothing", () => {
    expect(shownRed(bout(ANNA), bout(null), bout('unknown'))).toEqual([ANNA, null, null]);
  });

  it("'unknown' on both sides after a colour swap keeps each team's Fighter on its new side", () => {
    const swapped = bout('unknown', {
      redSideId: 'team-paris',
      blueSideId: 'team-lyon',
      blueOnPiste: 'unknown',
    });
    const first = keepOnPiste(bout(ANNA), EMPTY);
    const second = keepOnPiste(swapped, first.memory);

    expect(second.match.redOnPiste).toEqual(BEN);
    expect(second.match.blueOnPiste).toEqual(ANNA);
  });

  it('keeps each side apart', () => {
    const first = keepOnPiste(bout(ANNA), EMPTY);
    const second = keepOnPiste(bout('unknown', { blueOnPiste: null }), first.memory);

    expect(second.match.redOnPiste).toEqual(ANNA);
    expect(second.match.blueOnPiste).toBeNull();
  });
});

describe('who is on, read well', () => {
  it("shows a Fighter's bout as nobody on either side", () => {
    const fighters = bout(null, {
      redSideId: 'reg-ada',
      blueSideId: 'reg-mary',
      blueOnPiste: null,
    });

    expect(keepOnPiste(fighters, EMPTY).match).toMatchObject({
      redOnPiste: null,
      blueOnPiste: null,
    });
  });

  it('reads a payload with no on-piste field (an API of before 2a) as nobody', () => {
    const old = bout(ANNA, { redOnPiste: undefined, blueOnPiste: undefined });

    expect(keepOnPiste(old, EMPTY).match).toMatchObject({ redOnPiste: null, blueOnPiste: null });
  });
});
