/**
 * The fixed pieces of a format's drawing (S3, decision 16), each its width and its drawing at x 0:
 * a Pool (a small grid), two stacked levels, Swiss rows, a single elimination (a small tree, its
 * final in the accent, its bronze bout dashed), a double elimination (the tree and its lower
 * branch), and the arrow between two stages. Strokes are `currentColor`: the colour is the
 * theme's, through the class of the SVG or of a group. No raw colour (DESIGN.md).
 */
import type { ReactNode } from 'react';

export type PieceName = 'pools' | 'levels' | 'swiss' | 'single' | 'double' | 'arrow';

export const HEIGHT = 44;
const LINE = { stroke: 'currentColor', strokeWidth: 1.5, fill: 'none' } as const;

/** A Pool as a grid of `size` by `size` cells, at (x, y). */
function grid(x: number, y: number, side: number, cells = 3): ReactNode {
  const step = side / cells;
  const lines = Array.from({ length: cells - 1 }, (_, i) => step * (i + 1));
  return (
    <g>
      <rect x={x} y={y} width={side} height={side} rx={2} {...LINE} />
      {lines.map((at) => (
        <line key={`v${at}`} x1={x + at} y1={y} x2={x + at} y2={y + side} {...LINE} />
      ))}
      {lines.map((at) => (
        <line key={`h${at}`} x1={x} y1={y + at} x2={x + side} y2={y + at} {...LINE} />
      ))}
    </g>
  );
}

/** A tree of four leaves, two semi-finals and a final in the accent, at x 0. */
function tree(top: number): ReactNode {
  const leaf = (y: number) => <path d={`M0 ${y} H10 V${y + 8} H0`} {...LINE} />;
  return (
    <g>
      {leaf(top)}
      {leaf(top + 16)}
      <path d={`M10 ${top + 4} H18 V${top + 20} H10`} {...LINE} />
      <path className="text-accent" d={`M18 ${top + 12} H28`} {...LINE} strokeWidth={2.5} />
    </g>
  );
}

const PIECES: Record<PieceName, { width: number; draw: () => ReactNode }> = {
  pools: { width: 28, draw: () => grid(0, 8, 28) },
  levels: {
    width: 22,
    draw: () => (
      <g>
        {grid(0, 1, 19, 2)}
        {grid(0, 24, 19, 2)}
      </g>
    ),
  },
  swiss: {
    width: 26,
    draw: () => (
      <g>
        {[10, 22, 34].map((y) => (
          <g key={y}>
            <circle cx={5} cy={y} r={3} {...LINE} />
            <path d={`M9 ${y} H17`} {...LINE} />
            <circle cx={21} cy={y} r={3} {...LINE} />
          </g>
        ))}
      </g>
    ),
  },
  single: {
    width: 30,
    draw: () => (
      <g>
        {tree(4)}
        <path data-part="bronze" d="M14 38 H28" {...LINE} strokeDasharray="2 2" />
      </g>
    ),
  },
  double: {
    width: 30,
    draw: () => (
      <g>
        {tree(2)}
        <path data-part="lower" d="M0 36 H14 V24 H18" {...LINE} strokeWidth={1} />
      </g>
    ),
  },
  arrow: {
    width: 16,
    draw: () => (
      <g>
        <path d="M2 22 H13" {...LINE} />
        <path d="M9 18 L13 22 L9 26" {...LINE} />
      </g>
    ),
  },
};

/** A piece's width and drawing. */
export const pieceOf = (name: PieceName) => PIECES[name];
