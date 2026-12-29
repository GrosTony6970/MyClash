/**
 * The tiles of the bouts before and after this one show a team's colour chip beside its name (call
 * 6). It is the one chip, `TeamChip`. The bout's own names stand on the two columns, never here
 * (2026-12-29): `tests/a11y/pad-offline-drill.spec.ts` reads their chips there.
 *
 * Lyon Blades (green) fight Paris Rapiers (purple) on Piste 2. Before them, Marseille Sabres
 * (orange) fought Nice Dagues (teal); after them, Lille Lames (yellow) fight Metz Fers (amber). A
 * Fighters' bout shows no chip anywhere.
 *
 * web-staff has no React test setup: the header is drawn once on the server renderer, with the
 * page's context (router link, words, theme, the two buttons and the gear read) stood in.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { accentClassFor, type NextMatchInfo } from '@myclash/ui';
import { DEFAULT_SCORING_CONFIG, bestOfPlan, type SeriesPlan } from '@myclash/types';
import type { OnPiste } from '@myclash/types/lineups';
import type { MatchGear, TeamGearMember } from '@myclash/types/match-gear';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchHeader } from './MatchHeader';
import { NeighbourTile } from './NeighbourBouts';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => createElement('a', { href, className }, children),
}));
// The key, and its values in order: the round chip reads `scoring.rounds.counter(2/3)`.
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join('/')})` : key,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({
  useScoringTheme: () => ({ chromeScope: 'light', padScope: 'dark' }),
}));
vi.mock('../theme/ThemeSwitcher', () => ({ ThemeSwitcher: () => null }));
vi.mock('./CallButton', () => ({ CallButton: () => null }));
const gearRead = vi.hoisted(() => ({ gear: null as MatchGear | null }));
vi.mock('../lib/useMatchGear', () => ({ useMatchGear: () => gearRead.gear }));

const PREVIOUS: NextMatchInfo = {
  id: 'm0',
  matchNumberLabel: 'M0',
  roundCode: null,
  redName: 'Marseille Sabres',
  blueName: 'Nice Dagues',
  redColour: 'orange',
  blueColour: 'teal',
};
const NEXT: NextMatchInfo = {
  id: 'm2',
  matchNumberLabel: 'M2',
  roundCode: null,
  redName: 'Lille Lames',
  blueName: 'Metz Fers',
  redColour: 'yellow',
  blueColour: 'amber',
};
const COLOURS = ['orange', 'teal', 'yellow', 'amber'];

type Bout = {
  previous: NextMatchInfo;
  next: NextMatchInfo;
};

const TEAMS: Bout = { previous: PREVIOUS, next: NEXT };
const FIGHTERS: Bout = {
  previous: { ...PREVIOUS, redColour: null, blueColour: undefined },
  next: { ...NEXT, redColour: null, blueColour: undefined },
};

const NOBODY_ON = { red: null, blue: null };

/** The header's round state: by default a bout of one fight, no round chip. */
type Rounds = {
  roundsRun?: boolean;
  plan?: SeriesPlan;
  bestOf?: number;
  currentRound?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
};

const drawn = (
  bout: Bout,
  onPiste: { red: OnPiste | null; blue: OnPiste | null } = NOBODY_ON,
  rounds: Rounds = {},
) =>
  renderToStaticMarkup(
    createElement(MatchHeader, {
      matchId: 'm1',
      matchCode: 'M1',
      redName: 'Lyon Blades',
      blueName: 'Paris Rapiers',
      config: DEFAULT_SCORING_CONFIG,
      liceId: 'lice-2',
      onOpenCorrections: () => {},
      onPiste,
      roundsRun: false,
      plan: bestOfPlan(rounds.bestOf ?? 1),
      ...bout,
      ...rounds,
    }),
  );

afterEach(() => {
  gearRead.gear = null;
});

/** One tile of the "Previous / next" window, drawn alone: the window opens at a tap. */
const tile = (bout: NextMatchInfo) =>
  renderToStaticMarkup(
    createElement(NeighbourTile, {
      bout,
      label: 'tile',
      href: `/matches/${bout.id}`,
      config: DEFAULT_SCORING_CONFIG,
    }),
  );

/** `TeamChip`'s own shape: its wrapper, then the dot of a colour token. */
const chipOf = (colour: string) =>
  `<span class="inline-flex"><span aria-hidden="true" class="[^"]*${accentClassFor(colour)}"></span></span>`;

describe('MatchHeader', () => {
  it('names neither side: each name stands on its own column, once', () => {
    const header = drawn(TEAMS);
    expect(header).not.toContain('Lyon Blades');
    expect(header).not.toContain('Paris Rapiers');
  });

  it('opens the neighbours with one button, and shows none for a bout alone on its piste', () => {
    expect(drawn(TEAMS)).toContain('data-testid="open-neighbours"');
    const alone = { previous: null, next: null } as unknown as Bout;
    expect(drawn(alone)).not.toContain('data-testid="open-neighbours"');
  });

  it('shows each team’s chip before its name on the previous and next tiles', () => {
    expect(tile(PREVIOUS)).toMatch(new RegExp(`${chipOf('orange')} ?Marseille Sabres`));
    expect(tile(PREVIOUS)).toMatch(new RegExp(`${chipOf('teal')} ?Nice Dagues`));
    expect(tile(NEXT)).toMatch(new RegExp(`${chipOf('yellow')} ?Lille Lames`));
    expect(tile(NEXT)).toMatch(new RegExp(`${chipOf('amber')} ?Metz Fers`));
  });

  it('shows no chip on a Fighters’ bout', () => {
    const tiles = tile(FIGHTERS.previous) + tile(FIGHTERS.next);
    expect(tiles).toContain('Marseille Sabres');
    for (const colour of COLOURS) expect(tiles).not.toContain(accentClassFor(colour));
    expect(tiles).not.toContain('<span class="inline-flex">');
  });

  // Ruling 1185. Anna is on for Lyon and Marc for Paris; each side marks its own member.
  it('marks on the gear line the member each side has on the piste', () => {
    const named = (teamSlotId: string, name: string, position: number): TeamGearMember => ({
      teamSlotId,
      name,
      position,
      reserve: false,
      result: 'pass',
      reason: null,
      checkedAt: null,
    });
    gearRead.gear = {
      weaponName: 'Longsword',
      red: { kind: 'team', members: [named('slot-anna', 'Anna', 1), named('slot-ben', 'Ben', 2)] },
      blue: { kind: 'team', members: [named('slot-marc', 'Marc', 1)] },
    };
    const on = (teamSlotId: string): OnPiste => ({
      position: 1,
      teamSlotId,
      name: null,
      removed: false,
    });

    const header = drawn(TEAMS, { red: on('slot-anna'), blue: on('slot-marc') });

    const marks = [...header.matchAll(/pad\.gear\.onPiste <\/span>([^<]*)<\/span>/g)];
    expect(marks.map((m) => m[1])).toEqual([
      'Anna · scoring.gear.resultPass',
      'Marc · scoring.gear.resultPass',
    ]);
    expect(header).toContain('Ben · scoring.gear.resultPass');
  });
});

/** A chip: its words (after `scoring.rounds.`), then each side's wins between its corner dots. */
const chip = (words: string, red: number, blue: number) =>
  new RegExp(
    `scoring\\.rounds\\.${words}<span class="[^"]*tabular-nums[^"]*">` +
      `<span [^>]*></span>${red}<span class="mx-0.5">–</span>${blue}<span [^>]*></span></span>`,
  );
/** The round chip: "Round current/total", then each side's round wins. */
const roundChip = (current: number, total: number, red: number, blue: number) =>
  chip(`counter\\(${current}/${total}\\)`, red, blue);
/** A series of `count` duels of a bracket: stopped when decided, an extra duel when level. */
const duelPlan = (count: number) => ({ ...bestOfPlan(count), extra: true, duels: true });

describe('the round chip', () => {
  // The anti-goal pin (slice 6): an individual best-of-3 bout shows its chip as before.
  it('shows "Round 2/3 · 1–0" on a best-of-3 bout in round 2', () => {
    const rounds = {
      bestOf: 3,
      roundsRun: true,
      currentRound: 2,
      redRoundWins: 1,
      blueRoundWins: 0,
    };
    expect(drawn(FIGHTERS, NOBODY_ON, rounds)).toMatch(roundChip(2, 3, 1, 0));
  });

  it('shows no chip on a bout of one fight', () => {
    expect(drawn(FIGHTERS)).not.toContain('scoring.rounds.counter');
  });

  // A series of one duel runs its round (slice 6): the screen passes `isBestOf` (`runsRounds`).
  it('shows the chip on a bout of one duel, in the duel’s words', () => {
    const rounds = {
      bestOf: 1,
      roundsRun: true,
      plan: duelPlan(1),
      currentRound: 1,
      redRoundWins: 0,
      blueRoundWins: 0,
    };
    expect(drawn(TEAMS, NOBODY_ON, rounds)).toMatch(chip('duelCounter\\(1/1\\)', 0, 0));
  });
});

// Slice 6, B7: Lyon meets Paris over 4 duels; past the plan's count the chip reads the extra duel.
// The summary's `bestOf` is one off the plan here: a chip that read it would say otherwise. The
// words are the duel pill's (`duelPillWords`, closing review 3, I1): one owner with the TV.
describe('the duel chip', () => {
  const duels = (currentRound: number, red: number, blue: number) =>
    drawn(TEAMS, NOBODY_ON, {
      bestOf: 5,
      roundsRun: true,
      plan: duelPlan(4),
      currentRound,
      redRoundWins: red,
      blueRoundWins: blue,
    });

  it('shows "Duel 2 of 4 · 1–0" in duel 2, and "Duel 4 of 4" in duel 4', () => {
    expect(duels(2, 1, 0)).toMatch(chip('duelCounter\\(2/4\\)', 1, 0));
    expect(duels(2, 1, 0)).not.toContain('scoring.rounds.counter');
    expect(duels(4, 2, 1)).toMatch(chip('duelCounter\\(4/4\\)', 2, 1));
  });

  it('shows "Extra duel · 2–2" in duel 5 of 4', () => {
    expect(duels(5, 2, 2)).toMatch(chip('extraDuel', 2, 2));
  });
});
