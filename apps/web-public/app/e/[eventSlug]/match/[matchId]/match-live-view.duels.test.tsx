// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBoutFlow } from '@myclash/ui';
import type * as Ui from '@myclash/ui';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchLiveView } from './match-live-view';
import { mapMatchRow, type MatchSummary } from './match-row';

/**
 * The series lines of the public bout page (slice 6 plan, B9; call 30, correction 12): they ask the
 * page's one plan, never `bestOf > 1`. While a duel bout runs, the line is the one duel pill, the
 * hall TV's "Duel 2 of 3 · 1–0" (call 44). Lyon Blades (red) meet Paris Rapiers (blue). The chart
 * asks the same plan (B8's concern 1).
 */
vi.mock('./use-match-live-channel', () => ({
  useMatchLiveChannel: () => ({ freshness: { kind: 'live' }, landed: true }),
}));
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
// The chart's builder, watched: which rows the chart draws is `roundsRun`'s.
vi.mock('@myclash/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof Ui>();
  return { ...actual, buildBoutFlow: vi.fn(actual.buildBoutFlow) };
});

afterEach(() => {
  vi.mocked(buildBoutFlow).mockClear();
  document.body.replaceChildren();
});

/** Duels per phase: the Pools fight every one, the bracket 4 and the finals 3, stopped when decided. */
const duels = (pool: number, bracket = 4, finals = 3): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: pool, fightAll: true },
    bracket: { count: bracket, fightAll: false },
    finals: { count: finals, fightAll: false },
  },
});

const SUMMARY: MatchSummary = {
  roundCode: 'LSW-P1-M1',
  matchLabel: 'L1-P1-M01',
  redName: 'Lyon Blades',
  blueName: 'Paris Rapiers',
  redClub: null,
  blueClub: null,
  eventTimezone: 'Europe/Paris',
  referees: [],
  bestOf: 3,
  phaseType: 'pool',
  matchFormat: duels(3),
  scoringConfig: null,
  redColour: 'teal',
  blueColour: 'amber',
  redLogoUrl: null,
  blueLogoUrl: null,
};

/** The Final: the bracket fights 4 duels, the finals 3. */
const FINAL: MatchSummary = {
  ...SUMMARY,
  matchLabel: 'Final',
  phaseType: 'single_elim',
  matchFormat: duels(3, 4, 3),
};

const BOUT = {
  id: 'm-1',
  status: 'running',
  red_score: 3,
  blue_score: 2,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  current_round: 2,
  red_round_wins: 1,
  blue_round_wins: 0,
};

function draw(row: Record<string, unknown>, summary: MatchSummary) {
  document.body.innerHTML = renderToStaticMarkup(
    <I18nProvider locale="en">
      <MatchLiveView
        matchId="m-1"
        eventSlug="test-event"
        initialMatch={mapMatchRow({ ...BOUT, ...row })}
        initialScorers={null}
        initialSummary={summary}
        initialExchanges={[]}
        initialCorrections={[]}
        initialPenalties={[]}
        initialProtests={[]}
        initialLineups={[]}
        initialHeadToHead={null}
        backHref="/e/test-event/home"
        backLabelKey="publicApp.tournament.backToEventHome"
        sharePath="/e/test-event/match/m-1"
      />
    </I18nProvider>,
  );
}

const pill = () => document.querySelector('[data-testid="duel-pill"]')?.textContent ?? null;
const text = () => document.body.textContent ?? '';
const roundsRun = () => vi.mocked(buildBoutFlow).mock.calls.at(-1)?.[0].roundsRun;

describe('the round line above the board', () => {
  it('a best-of-3 bout keeps "Round 2/3 · Rounds 1–0" (the anti-goal)', () => {
    draw({}, { ...SUMMARY, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG });

    expect(text()).toContain('Round 2/3 · Rounds 1–0');
    expect(pill()).toBeNull();
  });

  it('a bout of one round shows no round line (the anti-goal: an individual bout)', () => {
    draw(
      { current_round: 1, red_round_wins: 0 },
      { ...SUMMARY, bestOf: 1, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG },
    );

    expect(text()).not.toMatch(/Round 1\/1|Rounds 0–0|Duel/);
    expect(pill()).toBeNull();
  });

  it('a running duel bout: the duel pill, the hall TV’s words', () => {
    draw({}, SUMMARY);

    expect(pill()).toBe('Duel 2 of 3 · 1–0');
    expect(text()).not.toContain('Round 2/3');
  });

  it('a bout of one duel shows it too (a best-of of 1 showed nothing)', () => {
    draw({ current_round: 1, red_round_wins: 0 }, { ...SUMMARY, bestOf: 1, matchFormat: duels(1) });

    expect(pill()).toBe('Duel 1 of 1 · 0–0');
  });

  it('a completed duel bout: no pill (the board says the duels won, call 44)', () => {
    draw({ status: 'completed', winner_team_id: 'team-lyon' }, SUMMARY);

    expect(pill()).toBeNull();
  });

  it('a Final counts the finals’ duels, not the bracket’s: "Duel 2 of 3", then "Extra duel"', () => {
    draw({}, FINAL);
    expect(pill()).toBe('Duel 2 of 3 · 1–0');

    draw({ current_round: 4, red_round_wins: 1, blue_round_wins: 1 }, FINAL);
    expect(pill()).toBe('Extra duel · 1–1');
  });
});

describe('the break line under the board', () => {
  const closed = (winnerColor: 'red' | 'blue' | null) => ({
    current_round: 1,
    red_round_wins: winnerColor === 'red' ? 1 : 0,
    awaiting_round_advance: true,
    rounds_json: [{ round: 1, redScore: 5, blueScore: 2, winnerColor, endReason: null }],
  });

  it('a best-of bout: "Round 1 complete" (the anti-goal)', () => {
    draw(closed('red'), { ...SUMMARY, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG });

    expect(text()).toContain('Round 1 complete');
  });

  it('between two duels: "Duel 1: Lyon Blades", or "Duel 1: drawn"', () => {
    draw(closed('red'), SUMMARY);
    expect(text()).toContain('Duel 1: Lyon Blades');
    expect(text()).not.toContain('Round 1 complete');
    expect(pill()).toBe('Duel 1 of 3 · 1–0 · ⏸');

    draw(closed(null), SUMMARY);
    expect(text()).toContain('Duel 1: drawn');
  });

  it('says nothing when the row holds no snapshot of the closed duel', () => {
    draw({ ...closed('red'), rounds_json: [] }, SUMMARY);

    expect(text()).not.toMatch(/Duel 1:|Round 1 complete/);
  });
});

describe('the chart', () => {
  it('draws the open duel only on a bout of one duel, as on a best-of', () => {
    draw({ current_round: 2 }, { ...SUMMARY, bestOf: 1, matchFormat: duels(1, 1, 1) });
    expect(roundsRun()).toBe(true);

    draw({}, { ...SUMMARY, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG });
    expect(roundsRun()).toBe(true);
  });

  it('draws every row of a bout of one round (the anti-goal)', () => {
    draw({ current_round: 1 }, { ...SUMMARY, bestOf: 1, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG });

    expect(roundsRun()).toBe(false);
  });
});

/** The board's two big numbers, red then blue. */
const board = () =>
  [...document.querySelectorAll('span.text-6xl')].map((score) => score.textContent);

describe("the board's two numbers (call 44, B10c)", () => {
  it('a running duel bout shows its running duel’s points, under the pill', () => {
    draw({}, SUMMARY);

    expect(board()).toEqual(['3', '2']);
    expect(pill()).toBe('Duel 2 of 3 · 1–0');
  });

  it('a completed duel bout shows its duels won', () => {
    draw({ status: 'completed', red_round_wins: 2, blue_round_wins: 1, red_score: 1 }, SUMMARY);

    expect(board()).toEqual(['2', '1']);
  });

  it('a completed best-of-3 keeps its last round’s points (the anti-goal)', () => {
    draw(
      { status: 'completed', red_round_wins: 2, blue_round_wins: 1 },
      { ...SUMMARY, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG },
    );

    expect(board()).toEqual(['3', '2']);
  });
});

// The Armoury (D17): the page mounts the bout's weapons under the board (`match-weapons.test.tsx`).
describe('the weapons of the bout', () => {
  it('a bout with Match weapons lists them; one with none draws no block', () => {
    draw({}, { ...SUMMARY, matchWeapons: { red: ['Rapier'], blue: [] } });
    expect(document.querySelector('[data-testid="match-weapons-red"]')?.textContent).toContain(
      'Number 1 · Rapier',
    );

    draw({}, SUMMARY);
    expect(text()).not.toContain('Weapons in this bout');
  });
});
