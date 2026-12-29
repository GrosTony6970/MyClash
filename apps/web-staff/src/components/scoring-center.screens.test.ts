/**
 * A protest in the bout's list on the pad: the screens' side.
 *
 * web-staff has no React test setup, so the screens are read as text. These
 * pins hold the WIRING: which list each screen hands to the shared history,
 * and what the bottom bar's "Exchanges: N" counts. The history's own rules (a
 * protest takes its place with no number) are held in `@myclash/ui`
 * (`exchange-timeline.test.ts`, `MatchTimeline.render.test.tsx`).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(join(__dirname, name), 'utf8');
const centre = read('ScoringCenterControls.tsx');
const bar = read('PadBottomBar.tsx');
const history = read('BoutHistory.tsx');
const result = read('MatchResultOverlay.tsx');
const drawer = read('MatchCorrectionsDrawer.tsx');

/** The argument object of the screen's one `buildUnifiedTimeline` call. */
function timelineArgs(source: string): string {
  const start = source.indexOf('buildUnifiedTimeline({');
  expect(start).toBeGreaterThan(0);
  return source.slice(start, source.indexOf('})', start));
}

describe('the bottom bar of the pad', () => {
  // What the pad hands the history (the server's protests and the waiting
  // ones) is pinned in `protest-chip.screens.test.ts`.
  it('counts hits and cards in "Exchanges: N", never a protest', () => {
    expect(bar).toContain(
      "const entriesCounted = events.filter((e) => e.kind !== 'protest').length;",
    );
    expect(bar).toContain("t('scoring.lice.exchangesCount', { count: String(entriesCounted) })");
  });

  it('keeps "Undo last entry" live while the list holds anything, a protest included', () => {
    expect(bar).toContain('disabled={events.length === 0 || undo.busy}');
  });
});

describe('the end-of-Match screen', () => {
  it('hands the server’s protests to the history, and none to the chart', () => {
    expect(timelineArgs(result)).toContain('protests: activeProtests,');
    const flow = result.slice(result.indexOf('buildBoutFlow({'));
    expect(flow.slice(0, flow.indexOf('})'))).not.toContain('protest');
  });
});

describe('the corrections drawer', () => {
  it('numbers its hits from the same history, protests in it', () => {
    expect(timelineArgs(drawer)).toContain('protests: activeProtests,');
  });
});

/**
 * A team's colour chip on the pad's history and flow legend (call 6): the wiring only. The chip
 * itself is held in `@myclash/ui` (`team-chip.render.test.tsx`).
 */
describe("a team bout's chip on the pad", () => {
  const view = read('MatchView.tsx');
  /** The JSX element that opens with `open`, up to its closing `/>`. */
  const element = (source: string, open: string) => {
    const start = source.indexOf(open);
    expect(start).toBeGreaterThan(0);
    return source.slice(start, source.indexOf('/>', start));
  };
  const coloursOfSides = ['redColour={redColour}', 'blueColour={blueColour}'];

  it('hands the bout’s team colours to the centre and to the end-of-Match screen', () => {
    for (const open of ['<ScoringCenterControls', '<PadBottomBar', '<MatchResultOverlay']) {
      expect(element(view, open)).toContain('redColour={match.redColour ?? null}');
      expect(element(view, open)).toContain('blueColour={match.blueColour ?? null}');
    }
  });

  it('puts the winning team’s chip before its name in the result headline', () => {
    const headline = result.slice(
      result.indexOf('function ResultHeadline('),
      result.indexOf('function BoutReview('),
    );
    expect(headline).toContain(
      "const winnerColour = winner === 'red' ? redColour : winner === 'blue' ? blueColour : null;",
    );
    expect(headline).toMatch(/<TeamChip colour=\{winnerColour\} \/>\s*\{winnerName\}/);
    // The headline takes the screen's props whole, the colours among them.
    expect(result).toContain('<ResultHeadline {...props} />');
    expect(headline).toMatch(/\| 'redColour'\s*\| 'blueColour'/);
  });

  it('hands them on to the history and the flow chart', () => {
    for (const [source, open] of [
      [centre, '<BoutHistory'],
      [bar, '<BoutHistory'],
      [history, '<MatchTimeline'],
      [result, '<MatchTimeline'],
      [result, '<BoutFlowChart'],
    ] as const) {
      for (const prop of coloursOfSides) expect(element(source, open)).toContain(prop);
    }
  });
});

/**
 * A series of duels on the pad (slice 6, B7): the wiring only. The words are the result's
 * (`result-headline.duels.test.ts`), the chip's and the break's (`match-header.test.ts`,
 * `round-break.duels.test.ts`), and the resume warning's (`resume-guard.duels.test.ts`).
 */
describe('a series of duels', () => {
  const view = read('MatchView.tsx');
  const element = (source: string, open: string) =>
    source.slice(source.indexOf(open), source.indexOf('/>', source.indexOf(open)));

  it('words the End button "End duel", a best-of\'s "End round", a bout\'s "End match"', () => {
    const end = bar.slice(bar.indexOf('data-testid="clock-end-button"'));
    expect(end).toMatch(
      /\{isBestOf\s+\? t\(duels \? 'scoring\.rounds\.endDuel' : 'scoring\.rounds\.endRound'\)\s+: t\('scoring\.clock\.endMatch'\)\}/,
    );
    expect(element(view, '<PadBottomBar')).toContain('duels={plan.duels}');
  });

  it('hands the plan to the result, which says "Points per duel" under the duels won', () => {
    expect(element(view, '<MatchResultOverlay')).toContain('duels={plan.duels}');
  });

  it('hands the screen’s one plan to the header, the break and the resume warning', () => {
    expect(element(view, '<MatchHeader')).toContain('plan={plan}');
    expect(element(view, '<RoundBreakDialog')).toContain('plan={plan}');
    expect(element(view, '<ResumeGuardDialog')).toContain('duels={plan.duels}');
  });

  it('charts the open duel on the result by the plan, not the summary’s count', () => {
    expect(element(view, '<MatchResultOverlay')).toContain('roundsRun={isBestOf}');
    const flow = result.slice(result.indexOf('buildBoutFlow({'));
    expect(flow.slice(0, flow.indexOf('})'))).toContain('roundsRun,');
  });
});

/**
 * A bout waiting for a Fighter (operator, 2026-11-24): the wiring only. The decision is
 * `sideMissing` (`lib/bout-sides.test.ts`); the behaviour is the browser story
 * `tests/a11y/pad-bout-waits-for-fighter.spec.ts`.
 */
describe('a bout waiting for a Fighter', () => {
  const view = read('MatchView.tsx');

  it('is asked once, of the bout on screen', () => {
    expect(view).toContain('const waitingForFighter = sideMissing(match);');
  });

  it('refuses a Start at the one door of the clock, forced or not', () => {
    const door = view.slice(view.indexOf('const onClockAction = useCallback('));
    const refusal = "if (action === 'start' && waitingForFighter) {";
    expect(door.indexOf(refusal)).toBeGreaterThan(0);
    expect(door.indexOf(refusal)).toBeLessThan(door.indexOf('!force &&'));
  });

  it('takes no hit or card, greys Start, and says why', () => {
    expect(view).toMatch(/!series\.awaitingStart &&\s+!waitingForFighter;/);
    expect(view).toContain('startBlocked={waitingForFighter}');
    expect(centre).toContain("(primary.action === 'start' && startBlocked)");
    expect(view).toContain("{t('pad.match.waitingForFighter')}");
  });

  it('greys the colour swap and the direct card of the drawer', () => {
    expect(view).toContain('sideMissing={waitingForFighter}');
    expect(drawer).toContain('disabled={disabled || sideMissing}');
    expect(drawer).toContain('disabled={busy || locked || sideMissing}');
  });
});
