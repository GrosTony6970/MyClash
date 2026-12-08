/**
 * The piste screen's Pool list prints a duel bout's duels won (slice 6 plan, call 37; B10c): Lyon
 * Blades beat Paris Rapiers 2 duels to 1, the last duel 3–5. A Pool list is not live, so it never
 * prints the last duel's points. An individual best-of keeps its last round's points (the
 * anti-goal), and a list the tablet kept from before 6b (no `duels` key) prints its scores, as
 * today.
 *
 * web-staff has no React test setup: the list is drawn once on the server renderer, with the
 * page's context (router, words, theme) stood in.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PoolMatchList } from '../../app/lices/[liceId]/_components/PoolMatchList';
import type { PoolMatchRow } from './tournament-context-types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../theme/ThemeProvider', () => ({
  useScoringTheme: () => ({ chromeScope: 'light', padScope: 'dark' }),
}));

const DUEL_BOUT: PoolMatchRow = {
  id: 'm1',
  lice_id: 'lice-1',
  lice_name: 'Piste 1',
  lice_number: 1,
  red_name: 'Lyon Blades',
  blue_name: 'Paris Rapiers',
  red_club_abbrev: null,
  blue_club_abbrev: null,
  red_score: 3,
  blue_score: 5,
  red_round_wins: 2,
  blue_round_wins: 1,
  duels: true,
  winner_registration_id: null,
  winner_team_id: 'team-lyon',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  red_team_color: 'green',
  blue_team_color: 'purple',
  status: 'completed',
  match_number_label: 'L1-P1-M01',
  roundCode: 'LSW-P1-M1',
};

/** The two score cells of the one row, red then blue. */
function scores(match: PoolMatchRow): string[] {
  const html = renderToStaticMarkup(
    createElement(PoolMatchList, { matches: [match], liceId: 'lice-1', scoringConfig: null }),
  );
  return [...html.matchAll(/<td class="[^"]*text-center font-mono[^"]*">([^<]*)<\/td>/g)].map(
    ([, score]) => score ?? '',
  );
}

describe('the piste screen’s Pool list', () => {
  it('prints a duel bout’s duels won', () => {
    expect(scores(DUEL_BOUT)).toEqual(['2', '1']);
  });

  it('an individual best-of keeps its last round (the anti-goal)', () => {
    expect(scores({ ...DUEL_BOUT, duels: false })).toEqual(['3', '5']);
  });

  it('a list kept from before 6b (no duels key) prints its scores', () => {
    const { duels: _flag, red_round_wins: _r, blue_round_wins: _b, ...kept } = DUEL_BOUT;
    expect(scores(kept)).toEqual(['3', '5']);
  });
});
