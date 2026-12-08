/**
 * The result of a decided series, as the pad says it (slice 6, B7 review): Lyon beat Paris. The
 * big score is the rounds won, and the small line under it names the unit and gives the points of
 * each (operator, 2026-10-11). A series of duels says "Points per duel"; a best-of bout keeps
 * "Points per round". The duels won are said once, by the score: no second line repeats them.
 *
 * Drawn on the server renderer, the words stood in by their key.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { describe, expect, it, vi } from 'vitest';
import { ResultHeadline } from './MatchResultOverlay';

vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/** Lyon (red) won 2 to 1: 5–2, 3–5, 5–4. */
function drawResult(duels: boolean) {
  return renderToStaticMarkup(
    createElement(ResultHeadline, {
      redName: 'Lyon',
      blueName: 'Paris',
      redScore: 2,
      blueScore: 1,
      redSideId: 'team-lyon',
      blueSideId: 'team-paris',
      winnerSideId: 'team-lyon',
      redColour: null,
      blueColour: null,
      rounds: [
        { round: 1, redScore: 5, blueScore: 2 },
        { round: 2, redScore: 3, blueScore: 5 },
        { round: 3, redScore: 5, blueScore: 4 },
      ],
      duels,
      resultReason: null,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    }),
  );
}

describe('the result of a decided series', () => {
  it('a best-of bout: "Points per round" (the anti-goal)', () => {
    const html = drawResult(false);

    expect(html).toContain('scoring.result.roundPoints');
    expect(html).not.toContain('scoring.result.duelPoints');
    expect(html).toContain('5 – 2 · 3 – 5 · 5 – 4');
  });

  it('a series of duels: "Points per duel", and the duels won said once, by the score', () => {
    const html = drawResult(true);

    expect(html).toContain('scoring.result.duelPoints');
    expect(html).not.toContain('scoring.result.roundPoints');
    expect(html).not.toContain('scoring.rounds.duelsTally');
    expect(html.match(/2 – 1/g)).toHaveLength(1);
    expect(html).toContain('5 – 2 · 3 – 5 · 5 – 4');
  });
});
