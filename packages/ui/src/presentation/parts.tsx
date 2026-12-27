'use client';

import type * as React from 'react';
import { useState } from 'react';
import type { Translator } from '../types/translator';
import { isWideText } from './name-size';
import type { NumberKey, SoloNumber } from './presentation-lines';
import type { DrawnSide } from './sides';

/**
 * The parts that the scenes share. Every size here follows the stage: a key of its type scale, an
 * `em` of the stage's own type (`text-stage-lead`, set by `PresentationStage`), or the stage unit.
 * The older small keys (`text-stage-club`, …) do not follow the height of a short, wide window.
 */

/** A line that rises into its place when the step moves, `delay` ms after the press. */
export function Rise({
  moves,
  delay,
  className = '',
  children,
}: {
  moves: boolean;
  delay: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={moves ? `motion-present-rise ${className}` : className}
      style={{ '--present-delay': `${delay}ms` } as React.CSSProperties}
    >
      {children}
    </div>
  );
}

/** The address of a picture until it fails to load. Another address has its own chance. */
function usePicture(url: string | null) {
  const [failed, setFailed] = useState<string | null>(null);
  return { src: url === failed ? null : url, onError: () => setFailed(url) };
}

/**
 * A Fighter's photo, or the initials in the side's colour (ruling 1836). `className` places it.
 * Hidden, it stays in the page: from step 2 to step 3 the same photo travels.
 */
export function Photo({
  side,
  shown,
  className,
}: {
  side: DrawnSide;
  shown: boolean;
  className: string;
}) {
  const { src, onError } = usePicture(side.photoUrl);
  const initials = [side.given, side.family].map((part) => [...part][0] ?? '').join('');
  return (
    <div
      data-testid={`presentation-photo-${side.color}`}
      aria-hidden={!shown}
      className={`@container absolute aspect-square overflow-hidden border-b-[calc(var(--stage-unit)*0.6)] ${className} ${shown ? '' : 'invisible opacity-0'}`}
      style={{
        borderColor: side.tint,
        background: `color-mix(in srgb, ${side.tint} 14%, var(--color-stage))`,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" onError={onError} className="h-full w-full object-cover" />
      ) : (
        <span
          className="flex h-full items-center justify-center font-display text-[44cqw] font-black leading-none"
          style={{ color: side.tint }}
        >
          {initials.toUpperCase()}
        </span>
      )}
    </div>
  );
}

/** The school, with its logo when it has one that loads. */
export function School({ club, className = '' }: { club: DrawnSide['club']; className?: string }) {
  const { src, onError } = usePicture(club?.logoUrl ?? null);
  if (!club) return null;
  return (
    <p
      className={`flex min-h-[1.5em] items-center gap-[0.5em] font-semibold leading-tight text-stage-foreground/80 ${className}`}
    >
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          onError={onError}
          className="size-[1.5em] shrink-0 rounded-full border border-stage-foreground/25 bg-stage-foreground/5 object-contain"
        />
      )}
      <span className="min-w-0 break-words">{club.name}</span>
    </p>
  );
}

const LABELS: Record<NumberKey, string> = {
  boutsWon: 'tv.presentation.boutsWon',
  hemaRank: 'tv.presentation.hemaRank',
  medals: 'tv.presentation.medals',
  winRate: 'tv.presentation.winRate',
};
export const labelOf = (key: NumberKey, t: Translator) => t(LABELS[key]);

/** The numbers of a side in one row, each over its label. Four long ones get the smaller type. */
export function Numbers({
  numbers,
  moves,
  delay,
  look,
  t,
}: {
  numbers: SoloNumber[];
  moves: boolean;
  delay: (at: number) => number;
  look: { row: string; figure: string; tightFigure: string; label: string };
  t: Translator;
}) {
  const figure = isLongRow(numbers) ? look.tightFigure : look.figure;
  return (
    <div className={`flex ${look.row}`}>
      {numbers.map(({ key, value }, at) => (
        <Rise key={key} moves={moves} delay={delay(at)}>
          <p
            className={`whitespace-nowrap font-extrabold leading-none tabular-nums text-stage-foreground ${figure}`}
          >
            {value}
          </p>
          <p className={`mt-[0.3em] leading-tight text-stage-foreground/70 ${look.label}`}>
            {labelOf(key, t)}
          </p>
        </Rise>
      ))}
    </div>
  );
}

/** "7 / 8", "#112", "5", "68%" are 13 signs; "10 / 12", "#1204", "12", "100%" are 18. */
const isLongRow = (numbers: SoloNumber[]) =>
  numbers.reduce((signs, { value }) => signs + value.length, 0) > 14;

/** The Fighter's own words (ruling 1825), as text: React escapes what was typed. */
export function OwnText({ side }: { side: DrawnSide }) {
  return (
    <p
      className={`break-words border-l-[calc(var(--stage-unit)*0.35)] pl-[calc(var(--stage-unit)*1.4)] font-medium leading-snug text-stage-foreground/90 ${isWideText(side.text ?? '') ? 'text-[0.75em]' : ''}`}
      style={{ borderColor: side.tint }}
    >
      {side.text}
    </p>
  );
}
