/**
 * The piste TV on a series of duels (slice 6 plan, calls 33 and 44; ruling 1304): the header's
 * pill "Duel 4 of 4 · 2–1", and under the clock the last three finished duels, one line each,
 * "1 Anna 5–2 Xavier", each side's name in its small tint. Axe reads the strip at 1280×720, where
 * its lines are small text (they need the 4.5:1 tint), and at 1920×1080. With ten duels the strip
 * still holds three lines, and the board ends on the screen.
 *
 * Axe reads the strip's lines and the pill only: the board around them is older than slice 6. The
 * scan must have checked each line's contrast, or it proves nothing.
 *
 * The API is stubbed (`tv-stub.ts`).
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import { BOUT, HALTED, openPisteTv } from './tv-stub';

const member = (name: string, position: number) => ({
  teamSlotId: `${name}-${position}`,
  position,
  name,
});
const teamOf = (names: string[]) => ({
  size: names.length,
  members: names.map((name, at) => member(name, at + 1)),
});
const LYON = ['Anna', 'Ben', 'Chloé', 'Dan'];
const PARIS = ['Xavier', 'Yann', 'Zoé', 'Will'];

let turn = 0;
const pick = (teamId: string, duel: number, name: string) => ({
  teamId,
  turn: ++turn,
  position: duel,
  teamSlotId: `${name}-${duel}`,
  name,
  removed: false,
  occurredAt: '2027-03-13T09:00:00.000Z',
  voided: false,
  duel,
});
const closed = (round: number, redScore: number, blueScore: number) => ({
  round,
  redScore,
  blueScore,
  winnerColor: redScore > blueScore ? 'red' : 'blue',
  endReason: 'time_limit',
});
/** The bout's copy of the format: each duel one round of 3:00, first to 5; `count` duels a phase. */
const formatOf = (count: number) => ({
  pointCap: 5,
  scoringDirection: 'forward',
  timerMode: 'countdown',
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
  maxDoubleHits: null,
  maxDoubleHitOutcome: 'double_loss_zero_scores',
  bestOf: { pool: 1, bracket: 1, finals: 1 },
  levelAtTime: {
    pool: [{ kind: 'draw' }],
    bracket: [{ kind: 'draw' }],
    finals: [{ kind: 'draw' }],
  },
  teamDuels: {
    pool: { count, fightAll: true },
    bracket: { count, fightAll: false },
    finals: { count, fightAll: false },
  },
});

/** A Pool of `red.length` duels, the last one running: every earlier one closed. */
function seriesBout(red: string[], blue: string[], scores: [number, number][]) {
  const count = red.length;
  const lineups = red.flatMap((name, at) => [
    pick('team-lyon', at + 1, name),
    pick('team-paris', at + 1, blue[at]!),
  ]);
  const won = (color: 0 | 1) => scores.filter((s) => s[color] > s[1 - color]).length;
  return {
    ...BOUT,
    redScore: 2,
    blueScore: 1,
    redSideId: 'team-lyon',
    blueSideId: 'team-paris',
    redFighterName: 'Lyon',
    blueFighterName: 'Paris',
    redColour: 'green',
    blueColour: 'violet',
    redTeam: teamOf(red),
    blueTeam: teamOf(blue),
    matchFormat: formatOf(count),
    bestOf: count,
    currentRound: count,
    redRoundWins: won(0),
    blueRoundWins: won(1),
    lineups,
    roundsJson: scores.map(([r, b], at) => closed(at + 1, r, b)),
    redOnPiste: { ...member(red[count - 1]!, count), removed: false },
    blueOnPiste: { ...member(blue[count - 1]!, count), removed: false },
  };
}

const STORY = seriesBout(LYON, PARIS, [
  [5, 2],
  [3, 5],
  [5, 4],
]);

/** Ten of the longest names a team: the shots of 4b's fixups. */
const LONG_RED = [
  'Marie-Charlotte de Montmorency-Laval',
  'Bartholomew Fitzgerald-Whitmore',
  'Jean-Baptiste Delacroix-Beaumont',
  'Maximilian von Hohenzollern-Berg',
  'Anne-Sophie Vandenberghe-Lefebvre',
  'Marie-Antoinette de Castelnau-Bretenoux',
  'Konstantin Wittelsbach-Sonnenberg',
  'Henriette de Rochechouart-Mortemart',
  'Friedrich-Wilhelm von Brandenburg',
  'Gabrielle de Polignac-Montbazon',
];
const LONG_BLUE = [
  'Guillaume de La Rochefoucauld',
  'Constance Beauharnais-Villeneuve',
  'Alexandre Kowalczyk-Brzezinski',
  'Éléonore de Saint-Exupéry',
  'Christophe Vanderhoeven-Dupont',
  'Bénédicte de La Tour d’Auvergne',
  'Wolfgang Liechtenstein-Rosenberg',
  'Apolline de Clermont-Tonnerre',
  'Sébastien Montmorency-Fosseux',
  'Ludivine de Talleyrand-Périgord',
];
const TEN = seriesBout(
  LONG_RED,
  LONG_BLUE,
  Array.from({ length: 9 }, (_, at) => [5, at % 5] as [number, number]),
);

const stripLines = (page: Page) => page.getByTestId('tv-duel').allTextContents();

/** No critical finding and no contrast finding on the strip and the pill; axe did read them. */
async function expectStripReadable(page: Page) {
  const results = await new AxeBuilder({ page })
    .include('[data-testid="tv-duel"]')
    .include('[data-testid="duel-pill"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const failing = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.id === 'color-contrast',
  );
  expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
  // Each line's number, two names and score (3 × 4), and the pill's words and two tallies.
  const checked = results.passes.find((pass) => pass.id === 'color-contrast')?.nodes.length ?? 0;
  expect(checked).toBe(15);
}

test('the strip of three duels and the pill: axe at 720p and 1080p', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openPisteTv(page, { bout: STORY, clock: HALTED });

  await expect(page.getByTestId('duel-pill')).toHaveText('Duel 4 of 4 · 2–1');
  await expect
    .poll(() => stripLines(page))
    .toEqual(['1Anna5–2Xavier', '2Ben3–5Yann', '3Chloé5–4Zoé']);
  await expect(page.getByTestId('tv-leg')).toHaveCount(0);
  await expectStripReadable(page);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await expectStripReadable(page);
});

test('ten duels: three lines, each name cut on its own, the board on a 1080p screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openPisteTv(page, { bout: TEN, clock: HALTED });

  await expect(page.getByTestId('tv-duel')).toHaveCount(3);
  await expect(page.getByTestId('tv-duel').first()).toContainText('7');
  // One line each: a line no taller than its one row of text.
  for (const line of await page.getByTestId('tv-duel').all()) {
    const box = (await line.boundingBox())!;
    const lineHeight = await line.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect(box.height).toBeLessThanOrEqual(lineHeight * 1.5);
  }
  // The board's last line is on the screen.
  const last = (await page.getByTestId('tv-duel').last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(1080);
});
