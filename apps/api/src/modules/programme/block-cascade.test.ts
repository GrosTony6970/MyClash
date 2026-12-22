import { describe, expect, it } from 'vitest';
import { shiftBlocksFrom } from './block-cascade';

const blocks = [
  { id: 'reg', startMin: 480, endMin: 540 }, // 08:00–09:00
  { id: 'ref', startMin: 540, endMin: 570 }, // 09:00–09:30
  { id: 'pool', startMin: 570, endMin: 720 }, // 09:30–12:00
];

describe('shiftBlocksFrom', () => {
  it('pushes the block at the cut and every later block forward by Δ', () => {
    // Drag "ref" (09:00) forward 30 min. ref + pool shift; reg stays.
    expect(shiftBlocksFrom(blocks, 540, 30)).toEqual([
      { id: 'ref', startMin: 570, endMin: 600 },
      { id: 'pool', startMin: 600, endMin: 750 },
    ]);
  });

  it('pulls blocks earlier on a backward move, clamped at 00:00', () => {
    // Drag "reg" (08:00) back 600 min → would be -120; clamps to 0 but keeps
    // its duration. Later blocks shift by the same raw Δ, also clamped.
    const out = shiftBlocksFrom(blocks, 480, -600);
    expect(out[0]).toEqual({ id: 'reg', startMin: 0, endMin: 60 });
  });

  it('leaves earlier blocks untouched', () => {
    const out = shiftBlocksFrom(blocks, 570, 60);
    expect(out.map((b) => b.id)).toEqual(['pool']);
  });

  it('returns nothing for a no-op move, or a cut after the last block starts', () => {
    expect(shiftBlocksFrom(blocks, 540, 0)).toEqual([]);
    expect(shiftBlocksFrom(blocks, 571, 30)).toEqual([]);
  });
});
