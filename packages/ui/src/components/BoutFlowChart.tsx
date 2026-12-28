'use client';

/**
 * BoutFlowChart — the cumulative score of a bout, drawn as a step chart.
 *
 * Rendered on the three surfaces that review a match rather than score it: the
 * pad's end-of-match overlay, the TV/projector scoreboard and the public match
 * page. Never on the live pad — that column is 360px of 44px touch targets.
 *
 * COLOURS ARE THE ORGANISER'S. Every stroke, band and dot resolves through
 * `sideColorsFor` → `sideStyle`, so a tournament run white-vs-black draws a
 * white line and a black line. There is deliberately no red/blue fallback here:
 * `'red'` and `'blue'` are the SIDE IDENTIFIERS in the data, not a palette.
 * `packages/ui` is not linted for raw palette colours, so `sideColorsFor` (and
 * its tests) is what keeps a hardcoded hex out.
 *
 * A step, not a line: score changes AT an event, so a diagonal between two
 * points would claim points were scored in between.
 *
 * Interaction is opt-in: a surface that passes `onHighlightChange` gets scrub +
 * keyboard; one that does not (the projector, which has no pointer) renders
 * inert with no handlers attached.
 *
 * The pieces live next door: `bout-flow-geometry` (scales + per-surface
 * sizing), `bout-flow-marks` (everything inside the viewBox),
 * `use-bout-flow-scrub` (pointer/keyboard) and `bout-flow-caption` (the text).
 */

import type * as React from 'react';
import { useMemo } from 'react';
import type { TournamentScoringConfig } from '@myclash/types';
import type { BoutFlowPoint, BoutFlowSeries } from '../utils/bout-flow';
import { formatMatchClock } from '../utils/format-match-clock';
import { sideColorsFor } from '../utils/side-color';
import { BOUT_FLOW_STYLES, CHART_W, boutFlowGeometry } from './bout-flow-geometry';
import type { BoutFlowScale } from './bout-flow-geometry';
import { Axes, Crosshair, EventMarkers, LeadBands, StepLine } from './bout-flow-marks';
import { describeBoutFlow, describeBoutFlowPoint } from './bout-flow-caption';
import { TeamChip } from './team-chip';

/** A fighter's colour beside their number, never as its ink (D38). The ring is its edge. */
function SideDot({ hex }: { hex: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 shrink-0 rounded-full ring-1 ring-inset ring-foreground/50"
      style={{ backgroundColor: hex }}
    />
  );
}
import { useBoutFlowScrub } from './use-bout-flow-scrub';

export type { BoutFlowScale } from './bout-flow-geometry';

export interface BoutFlowChartProps {
  series: BoutFlowSeries;
  /** The tournament's scoring config — the source of both side colours. */
  config: TournamentScoringConfig | null | undefined;
  redName: string;
  blueName: string;
  /**
   * Each side's team colour, for the chip beside its score in the legend (call 6); null on a
   * Fighter's side. Required, so every surface says which it shows.
   */
  redColour: string | null;
  blueColour: string | null;
  /** Which surface this paints on, so side colours stay legible against it. */
  surface?: 'dark' | 'light';
  scale?: BoutFlowScale;
  /** Shared timeline number currently highlighted, or null. */
  highlightNumber?: number | null;
  /** Provide to enable scrub + keyboard. Omit for a static render. */
  onHighlightChange?: (n: number | null) => void;
  /** Beside `onHighlightChange`: a finger that comes down on the line, or a key, never a mouse that passes. */
  onPick?: (n: number) => void;
  /**
   * A replay: what comes after this hit is drawn faint, on the axes of the whole round. But for the clock's pauses
   * (`series.pauses`), which stay in full ink: the page that plays has none.
   */
  drawnUpTo?: number | null;
  /** A replay: the sentence under the line is not said aloud at each hit. */
  quiet?: boolean;
  /** App-local translator — packages/ui has no i18n context of its own. */
  t: (key: string, params?: Record<string, string>) => string;
  className?: string;
}

export function BoutFlowChart({
  series,
  config,
  redName,
  blueName,
  redColour,
  blueColour,
  surface = 'dark',
  scale = 'compact',
  highlightNumber = null,
  onHighlightChange,
  onPick,
  drawnUpTo = null,
  quiet,
  t,
  className,
}: BoutFlowChartProps): React.ReactElement | null {
  const styles = BOUT_FLOW_STYLES[scale];
  const colors = useMemo(() => sideColorsFor(config, surface), [config, surface]);
  const geo = useMemo(() => boutFlowGeometry(series, styles, formatMatchClock), [series, styles]);

  const { points } = series;
  const activeIndex = points.findIndex((p) => p.number === highlightNumber);
  const active = activeIndex >= 0 ? points[activeIndex] : undefined;
  const last = points[points.length - 1];
  const { svgRef, handlers } = useBoutFlowScrub(
    points,
    geo,
    activeIndex,
    onHighlightChange,
    onPick,
  );

  // Only the origin: nothing has happened yet, so there is no story to tell.
  if (points.length < 2 || !last) return null;
  const chipName = (name: string) => (scale === 'tv' ? undefined : name);
  const shown = active ?? last;
  const drawn =
    drawnUpTo === null
      ? points
      : points.slice(0, points.findIndex((p) => p.number === drawnUpTo) + 1);
  const marks = (part: BoutFlowPoint[]) => (
    <>
      <LeadBands points={part} geo={geo} colors={colors} />
      <EventMarkers
        series={{ ...series, points: part }}
        geo={geo}
        surface={surface}
        styles={styles}
      />
      <StepLine points={part} geo={geo} colors={colors} width={styles.stroke} side="red" />
      <StepLine points={part} geo={geo} colors={colors} width={styles.stroke} side="blue" />
    </>
  );

  return (
    <div className={`w-full ${styles.panel} ${className ?? ''}`}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <p className={styles.title}>{t('scoring.boutFlow.title')}</p>
        {/* The score at the scrubbed point, each beside its fighter's colour. The colour was the
            numbers' ink: 3.45:1 for blue on the dark pad (known-deviations D41, ruling of D38).
            A team side adds its own chip, named by the team: this line names no one. Not on the
            projector, where a hover tooltip has no pointer to show it (D20); the chip is
            decorative there, as the side dot is, and the chart's label names both sides. */}
        <p className={`inline-flex items-center gap-1 ${styles.score}`}>
          <SideDot hex={colors.red} />
          <TeamChip colour={redColour} name={chipName(redName)} dark={surface === 'dark'} />
          {shown.red}
          <span className={styles.label}>:</span>
          {shown.blue}
          <TeamChip colour={blueColour} name={chipName(blueName)} dark={surface === 'dark'} />
          <SideDot hex={colors.blue} />
        </p>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${CHART_W} ${geo.height}`}
        role="img"
        aria-label={t('scoring.boutFlow.ariaLabel', { redName, blueName })}
        className="h-auto w-full touch-none"
        {...handlers}
      >
        <Axes series={series} geo={geo} styles={styles} t={t} />
        {drawn.length < points.length && <g opacity={0.25}>{marks(points)}</g>}
        {marks(drawn)}
        {active && (
          <Crosshair point={active} index={activeIndex} geo={geo} colors={colors} styles={styles} />
        )}
      </svg>

      <p className={`mt-1 ${styles.summary}`} aria-live={quiet ? 'off' : 'polite'}>
        {active
          ? describeBoutFlowPoint(active, redName, blueName, t)
          : describeBoutFlow(series, redName, blueName, t)}
      </p>
    </div>
  );
}
