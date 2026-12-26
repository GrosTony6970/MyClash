import type { ReactNode } from 'react';
import { sideColorsForTokens } from '@myclash/ui';

/**
 * A finished bout's two figures, the winner's in bold, each in its side's colour from the Tournament's own
 * config. This page is a light surface, so a black or white side is clamped to stay legible.
 */
export function ScoreLine({
  board,
  winner,
  colors,
  children,
}: {
  board: { red: number; blue: number };
  winner: 'red' | 'blue' | null;
  colors: { red: string; blue: string } | null | undefined;
  children?: ReactNode;
}) {
  const { red, blue } = sideColorsForTokens(colors, 'light');
  return (
    <p className="mt-0.5 flex items-center text-xs">
      <span className="font-mono">
        <span className={winner === 'red' ? 'font-bold' : undefined} style={{ color: red }}>
          {board.red}
        </span>
        <span className="text-foreground-secondary mx-1">–</span>
        <span className={winner === 'blue' ? 'font-bold' : undefined} style={{ color: blue }}>
          {board.blue}
        </span>
      </span>
      {children}
    </p>
  );
}
