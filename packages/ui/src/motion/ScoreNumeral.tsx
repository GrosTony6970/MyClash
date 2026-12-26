'use client';

import type * as React from 'react';
import { useTick } from './hooks';

/** Each class whole: the gate `quality:css-vars` reads the text. */
const TICK = { up: 'motion-tick-up', down: 'motion-tick-down' } as const;

/**
 * A live score that ticks when it changes: the new number is on the screen at once, and slides into
 * its place. `motion.css` draws the number that goes away, so the text here is always one number.
 *
 * `identity` says what is counted (`scoreIdentityOf`). `armed`: the surface's first read has landed.
 * When it ticks is `tick.ts`'s rule.
 */
export function ScoreNumeral({
  value,
  identity,
  armed,
  className = '',
  style,
}: {
  value: number;
  identity: string;
  armed: boolean;
  className?: string;
  style?: React.CSSProperties;
}): React.ReactElement {
  const { beat, direction, from } = useTick({ identity, value, armed });
  return (
    <span className={`motion-numeral ${className}`.trim()} style={style}>
      {/* A new key for each beat, so a second tick starts its movement again. */}
      <span
        key={beat}
        className={direction ? `inline-block ${TICK[direction]}` : 'inline-block'}
        data-from={from ?? undefined}
      >
        {value}
      </span>
    </span>
  );
}
