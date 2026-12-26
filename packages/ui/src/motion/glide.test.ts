import { describe, expect, it } from 'vitest';
import { glideMoves, type GlideInput, type Point } from './glide';

/** Rows of a table: each id at its height. */
const rows = (heights: Record<string, number>): Map<string, Point> =>
  new Map(Object.entries(heights).map(([id, y]) => [id, { x: 0, y }]));

const moves = (input: Partial<GlideInput>) =>
  Object.fromEntries(
    glideMoves({
      armed: true,
      wasArmed: true,
      before: rows({ a: 0, b: 40 }),
      after: rows({ b: 0, a: 40 }),
      inFlight: new Map(),
      onSetChange: 'still',
      ...input,
    }),
  );

describe('glideMoves', () => {
  it('starts each row from the place it had', () => {
    expect(moves({})).toEqual({ a: { x: 0, y: -40 }, b: { x: 0, y: 40 } });
  });

  it('moves nothing while it is not armed', () => {
    expect(moves({ armed: false })).toEqual({});
  });

  it('draws the first landed read still: armed turned true at this paint (call O)', () => {
    expect(moves({ wasArmed: false })).toEqual({});
  });

  it('leaves out a child that kept its place', () => {
    const before = rows({ a: 0, b: 40, c: 80 });

    expect(moves({ before, after: rows({ a: 0, c: 40, b: 80 }) })).toEqual({
      b: { x: 0, y: -40 },
      c: { x: 0, y: 40 },
    });
  });

  it('starts a child that still glides from where it is on the screen', () => {
    const inFlight = new Map([['a', { x: 0, y: -10 }]]);

    // Its layout place was 40 and it was drawn at 30; it now sits at 80.
    expect(moves({ before: rows({ a: 40 }), after: rows({ a: 80 }), inFlight })).toEqual({
      a: { x: 0, y: -50 },
    });
    // Its layout place did not change: it goes on from where it is.
    expect(moves({ before: rows({ a: 40 }), after: rows({ a: 40 }), inFlight })).toEqual({
      a: { x: 0, y: -10 },
    });
  });

  it('moves nothing when it knows no place before', () => {
    expect(moves({ before: new Map() })).toEqual({});
    expect(moves({ before: new Map(), onSetChange: 'survivors' })).toEqual({});
  });

  it('moves nothing when the rows themselves changed, where the caller asks for still', () => {
    expect(moves({ after: rows({ b: 0 }) })).toEqual({});
    expect(moves({ after: rows({ c: 0, b: 40, a: 80 }) })).toEqual({});
    expect(moves({ after: rows({ c: 0, a: 40 }) })).toEqual({});
  });

  it('moves those that stay when the caller asks for the survivors, and no new one', () => {
    expect(moves({ after: rows({ c: 0, a: 40 }), onSetChange: 'survivors' })).toEqual({
      a: { x: 0, y: -40 },
    });
  });

  it('leaves out a move under half a pixel', () => {
    expect(moves({ before: rows({ a: 0, b: 40 }), after: rows({ a: 0.4, b: 40.5 }) })).toEqual({
      b: { x: 0, y: -0.5 },
    });
  });

  it('moves sideways too', () => {
    const at = (x: number) => new Map([['a', { x, y: 0 }]]);

    expect(moves({ before: at(0), after: at(200) })).toEqual({ a: { x: -200, y: 0 } });
  });
});
