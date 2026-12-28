/**
 * The bout review of the pad's result screen ends its line on the board (ruling 1967): a bout that its
 * doubles ended as a draw has its board wiped, and its line kept the points earned.
 *
 * web-staff has no React test setup: the screen is drawn once on the server renderer, with the page's
 * context (words, theme) stood in.
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_MATCH_FORMAT_CONFIG, DEFAULT_SCORING_CONFIG } from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, it, vi } from 'vitest';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import { MatchResultOverlay, type MatchResultOverlayProps } from './MatchResultOverlay';

vi.mock('@myclash/next-i18n/client', async () => {
  const { createTranslator, getMessages } = await import('@myclash/i18n');
  return { useI18n: () => ({ t: createTranslator(getMessages('en')) }) };
});
vi.mock('../theme/ThemeProvider', () => ({
  useScoringTheme: () => ({ chromeScope: 'light', padScope: 'dark' }),
}));

const row = (sequence: number, round_number: number, over: Partial<ExchangeRow>): ExchangeRow => ({
  id: `x${sequence}`,
  sequence,
  type: 'clean',
  voided: false,
  occurredAt: `2026-12-26T10:0${sequence}:00Z`,
  clockTimeMs: null,
  scoringSide: 'red',
  scoreDelta: 2,
  defenderDelta: null,
  round_number,
  ...over,
});
const double = { type: 'double' as const, scoringSide: null, scoreDelta: null };

/** The text of the result screen, without its tags. */
function screen(exchanges: ExchangeRow[], over: Partial<MatchResultOverlayProps>) {
  const scoring = {
    activeExchanges: exchanges,
    activePenalties: [],
    activeProtests: [],
    protestCountFor: () => 0,
  } as unknown as MatchScoringData;
  const html = renderToStaticMarkup(
    createElement(MatchResultOverlay, {
      redName: 'Léa Fontaine',
      blueName: 'Marc Petit',
      redSideId: 'reg-lea',
      blueSideId: 'reg-marc',
      redColour: null,
      blueColour: null,
      redScore: 0,
      blueScore: 0,
      winnerSideId: null,
      duels: false,
      resultReason: null,
      roundsRun: false,
      scoringConfig: DEFAULT_SCORING_CONFIG,
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      phaseType: 'pool',
      clockState: null,
      scoring,
      protestLive: false,
      onProtest: () => undefined,
      nextMatchHref: null,
      onClose: () => undefined,
      ...over,
    }),
  );
  return html.replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ');
}

const ended = (reason: string) => ({ endReason: reason, resultReason: reason });
const HITS = [row(1, 1, {}), row(2, 1, double)];

describe('the line of the pad’s result screen', () => {
  it('ends on 0 : 0 when the doubles ended the bout as a draw, and says no "double loss"', () => {
    const said = screen(HITS, ended('max_doubles_draw'));
    expect(said).toContain('Draw 0 – 0');
    expect(said).toContain('Bout flow 0 : 0');
    expect(said).not.toMatch(/double loss/iu);
  });

  it('ends on 0 : 0 and says "double loss" for a loss for both, as before', () => {
    const said = screen(HITS, ended('max_doubles'));
    expect(said).toContain('Bout flow 0 : 0');
    expect(said).toContain('· double loss');
  });

  it('keeps its points when the result stands, as before', () => {
    const stands = { ...ended('max_doubles_result_stands'), winnerSideId: 'reg-lea', redScore: 2 };
    expect(screen(HITS, stands)).toContain('Bout flow 2 : 0');
  });

  it('shows the open round under the numbers of the list beside it', () => {
    const rounds = [row(1, 1, {}), row(2, 1, {}), row(3, 2, {}), row(4, 2, {})];
    const said = screen(rounds, { roundsRun: true, currentRound: 2, redScore: 4 });
    // The two marks of the axis, then its name.
    expect(said).toContain('3 4 Exchange');
  });
});

describe('the pad’s own round', () => {
  // The screen of a series: its last round can meet the doubles limit while the bout says "rounds spent".
  it('is asked for the reason its line ends on, before the bout’s', () => {
    const view = readFileSync(new URL('./MatchView.tsx', import.meta.url), 'utf8');
    expect(view).toContain(
      'endReason={roundEndReason(match.roundsJson, series.round, match.endReason)}',
    );
  });
});
