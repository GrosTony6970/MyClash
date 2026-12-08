/**
 * The pad's header shows a team's colour chip beside its name (call 6): on the bout's own line and
 * on the tiles of the bouts before and after it. It is the one chip, `TeamChip`.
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
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import type { OnPiste } from '@myclash/types/lineups';
import type { MatchGear, TeamGearMember } from '@myclash/types/match-gear';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchHeader } from './MatchHeader';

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
const COLOURS = ['green', 'purple', 'orange', 'teal', 'yellow', 'amber'];

type Bout = {
  redColour: string | null;
  blueColour: string | null;
  previous: NextMatchInfo;
  next: NextMatchInfo;
};

const TEAMS: Bout = { redColour: 'green', blueColour: 'purple', previous: PREVIOUS, next: NEXT };
const FIGHTERS: Bout = {
  redColour: null,
  blueColour: null,
  previous: { ...PREVIOUS, redColour: null, blueColour: undefined },
  next: { ...NEXT, redColour: null, blueColour: undefined },
};

const NOBODY_ON = { red: null, blue: null };

/** The header's round state: by default a bout of one fight, no round chip. */
type Rounds = {
  roundsRun?: boolean;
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
      ...bout,
      ...rounds,
    }),
  );

afterEach(() => {
  gearRead.gear = null;
});

/** `TeamChip`'s own shape: its wrapper, then the dot of a colour token. */
const chipOf = (colour: string) =>
  `<span class="inline-flex"><span aria-hidden="true" class="[^"]*${accentClassFor(colour)}"></span></span>`;

describe('MatchHeader', () => {
  it('shows each team’s chip beside its name on the bout’s own line', () => {
    const header = drawn(TEAMS);
    expect(header).toMatch(new RegExp(`${chipOf('green')} ?<span>Lyon Blades</span>`));
    expect(header).toMatch(new RegExp(`<span>Paris Rapiers</span>${chipOf('purple')}`));
  });

  it('shows each team’s chip before its name on the previous and next tiles', () => {
    const header = drawn(TEAMS);
    expect(header).toMatch(new RegExp(`${chipOf('orange')} Marseille Sabres`));
    expect(header).toMatch(new RegExp(`${chipOf('teal')} Nice Dagues`));
    expect(header).toMatch(new RegExp(`${chipOf('yellow')} Lille Lames`));
    expect(header).toMatch(new RegExp(`${chipOf('amber')} Metz Fers`));
  });

  it('shows no chip on a Fighters’ bout', () => {
    const header = drawn(FIGHTERS);
    for (const colour of COLOURS) expect(header).not.toContain(accentClassFor(colour));
    expect(header).not.toContain('<span class="inline-flex">');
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

/** The round chip: "Round current/total", then each side's round wins between its corner dots. */
const roundChip = (current: number, total: number, red: number, blue: number) =>
  new RegExp(
    `scoring\\.rounds\\.counter\\(${current}/${total}\\)<span class="[^"]*tabular-nums[^"]*">` +
      `<span [^>]*></span>${red}<span class="mx-0.5">–</span>${blue}<span [^>]*></span></span>`,
  );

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
  it('shows the chip on a bout of one duel', () => {
    const rounds = {
      bestOf: 1,
      roundsRun: true,
      currentRound: 1,
      redRoundWins: 0,
      blueRoundWins: 0,
    };
    expect(drawn(TEAMS, NOBODY_ON, rounds)).toMatch(roundChip(1, 1, 0, 0));
  });
});
