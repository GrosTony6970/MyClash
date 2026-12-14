import { describe, expect, it } from 'vitest';
import { doubleElimBracket, singleElimBracket } from '@myclash/rules/scheduling';
import { feedersOf, type FeederSlot } from './bracket-feeders';

const slotsOf = (
  slots: ReadonlyArray<{ round: number; position: number; homeSource: string; awaySource: string }>,
): FeederSlot[] =>
  slots.map((s) => ({
    matchId: `${s.round}-${s.position}`,
    round: s.round,
    position: s.position,
    sourceARef: s.homeSource,
    sourceBRef: s.awaySource,
  }));

describe('feedersOf', () => {
  it('names the two bouts each bout of a single elimination waits for', () => {
    const feeders = feedersOf(slotsOf(singleElimBracket(8).slots), {
      type: 'single_elim',
      config: {},
    });
    expect(feeders.get('1-1')).toEqual([]);
    expect(feeders.get('2-1')).toEqual(['1-1', '1-2']);
    expect(feeders.get('2-2')).toEqual(['1-3', '1-4']);
  });

  it('follows the winners and the losers of a double elimination, up to the reset', () => {
    const bracket = doubleElimBracket(8, { grandFinalReset: true });
    const { wbRounds, lbRounds } = bracket;
    const feeders = feedersOf(slotsOf(bracket.slots), {
      type: 'double_elim',
      config: { wbRounds, lbRounds },
    });
    const id = (round: number, position = 1) => `${round}-${position}`;
    // The first losers' round: the losers of winners' bouts 1 and 2.
    expect(feeders.get(id(wbRounds + 1))).toEqual([id(1, 1), id(1, 2)]);
    const grandFinal = wbRounds + lbRounds + 1;
    expect(feeders.get(id(grandFinal))).toEqual([id(wbRounds), id(wbRounds + lbRounds)]);
    // Both sides of the reset come from the grand final: it is named once.
    expect(feeders.get(id(grandFinal + 1))).toEqual([id(grandFinal)]);
  });

  it('leaves out a feeder that is not in this run', () => {
    // The finals bar holds the final alone: its semi-finals are in the bar before.
    const final = slotsOf(singleElimBracket(8).slots).filter((s) => s.round === 3);
    expect(feedersOf(final, { type: 'single_elim', config: {} }).get('3-1')).toEqual([]);
  });

  it('reads nothing in a side that is not fed by a bout', () => {
    const slot = { matchId: 'm', round: 1, position: 1, sourceARef: 'seed 1', sourceBRef: null };
    expect(feedersOf([slot], { type: 'single_elim', config: {} }).get('m')).toEqual([]);
  });
});
