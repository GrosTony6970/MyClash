import { describe, expect, it } from 'vitest';
import { moved, previewOf, sentIds, type DrawForm } from './team-draw-form';

/** "Draw teams" (slice 5): Marc ticks people, moves them, and reads how many teams they make. */
const form = (order: string[], ticked: string[] = order): DrawForm => ({
  order,
  ticked: new Set(ticked),
  mode: 'order',
});

describe('moved', () => {
  it('moves the third to the top, the others keeping their order', () => {
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
  });

  it('leaves the order alone for a place out of the list', () => {
    expect(moved(['a', 'b'], 0, 2)).toEqual(['a', 'b']);
    expect(moved(['a', 'b'], -1, 0)).toEqual(['a', 'b']);
  });
});

describe('sentIds', () => {
  it('sends the ticked only, in the order shown', () => {
    expect(sentIds(form(['c', 'a', 'b'], ['b', 'c']))).toEqual(['c', 'b']);
  });
});

describe('previewOf', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `p${i}`);

  it('20 ticked at size 3: 6 teams, 2 left over', () => {
    expect(previewOf(form(twenty), 3)).toEqual({ teams: 6, leftOver: 2 });
  });

  it('counts the ticked only', () => {
    expect(previewOf(form(twenty, twenty.slice(0, 6)), 3)).toEqual({ teams: 2, leftOver: 0 });
  });

  it('no team size: no team, everyone ticked left over', () => {
    expect(previewOf(form(['a', 'b']), null)).toEqual({ teams: 0, leftOver: 2 });
  });
});
