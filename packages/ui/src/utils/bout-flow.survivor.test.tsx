import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { buildBoutFlow } from './bout-flow';
import { BOUT_FLOW_STYLES, boutFlowGeometry } from '../components/bout-flow-geometry';
import { Axes } from '../components/bout-flow-marks';

/**
 * The bout-flow chart draws the point cap as its finish line. Survivor hides the cap (ruling 1231;
 * slice 3 plan, S6): a team out ends the bout, so the chart of a format whose survivor rule can be
 * played draws none. A survivor rule the format refuses (a score counting down) is no rule: the cap
 * line stays, as the cap ends that bout.
 */
const OWN: MatchFormatConfig['teamSwap'] = { count: 'points', every: 5, who: 'own' };

function chart(more: Partial<MatchFormatConfig>) {
  const series = buildBoutFlow({
    corrections: [],
    exchanges: [],
    penalties: [],
    redSideId: 'r',
    blueSideId: 'b',
    phaseType: 'pool',
    roundsRun: false,
    matchFormat: { ...DEFAULT_MATCH_FORMAT_CONFIG, ...more },
  });
  const styles = BOUT_FLOW_STYLES.compact;
  const geo = boutFlowGeometry(series, styles, (ms) => String(ms));
  const svg = renderToStaticMarkup(
    <svg>
      <Axes series={series} geo={geo} styles={styles} t={(k) => k} />
    </svg>,
  );
  return { series, geo, svg };
}

describe('the bout-flow cap line under survivor', () => {
  it('is not drawn for a survivor format', () => {
    const { series, geo, svg } = chart({ teamSwap: OWN });
    expect(series.pointCap).toBeNull();
    expect(geo.capY).toBeNull();
    expect(svg).not.toContain('stroke-dasharray');
  });

  it('is not drawn for a venues format, as before', () => {
    expect(chart({ scoringUnit: 'venues' }).series.pointCap).toBeNull();
  });

  it('is drawn for a points format', () => {
    expect(chart({}).series.pointCap).toBe(DEFAULT_MATCH_FORMAT_CONFIG.pointCap);
  });

  it('is drawn for another swap rule', () => {
    const together = { count: 'points', every: 5, who: 'together' } as const;
    expect(chart({ teamSwap: together }).series.pointCap).toBe(
      DEFAULT_MATCH_FORMAT_CONFIG.pointCap,
    );
  });

  it('stays for an `own` format with a score counting down, which survivor refuses', () => {
    const { series, geo, svg } = chart({
      teamSwap: OWN,
      scoringDirection: 'reverse_zero_loses',
    });
    expect(series.pointCap).toBe(DEFAULT_MATCH_FORMAT_CONFIG.pointCap);
    expect(geo.capY).not.toBeNull();
    expect(svg).toContain('stroke-dasharray');
  });
});
