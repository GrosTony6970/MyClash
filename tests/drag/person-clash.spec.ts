import { expect, test } from '@playwright/test';
import { LICE_A, LICE_B, at, match, refereeMatchAssignmentsFixture } from './schedule-grid.fixture';
import {
  SCHEDULE_URL,
  card,
  dragCardToCell,
  mockApi,
  settledReadCount,
  slotOfCard,
} from './schedule-grid.harness';

/**
 * The board's person check (rulings 1105, 1131), the half that has to be current.
 *
 * Anna Roux fights in Pool 1 · Longsword Open (Piste 1, 10:00–10:10) and for team Lyon (Piste 2,
 * 11:00–11:15). The board starts silent. Moving somebody else's Pool bout to 11:00 stretches her
 * Pool over Lyon's bout: none of HER bouts moved, only the block rule sees her in two places. And
 * the line has to appear off the cards on screen, not off a fresh person list: the read count is
 * the assertion that carries that.
 */

const POOL_1 = {
  poolId: 'pool-ls-1',
  poolName: 'Pool 1',
  phaseId: 'ph-ls-pool',
  tournamentId: 't-ls',
  tournamentName: 'Longsword Open',
};
const schedule = [
  match({
    ...POOL_1,
    id: 'a1a1a1a1-0000-4000-8000-000000000001',
    roundCode: 'LSW-P1-M1',
    liceId: LICE_A,
    scheduledAt: at('10:00'),
    redSideId: 'reg-anna',
    redFighterName: 'Anna Roux',
    blueSideId: 'reg-bea',
    blueFighterName: 'Bea Klein',
  }),
  match({
    ...POOL_1,
    id: 'a1a1a1a1-0000-4000-8000-000000000002',
    matchNumberLabel: 'M2',
    roundCode: 'LSW-P1-M2',
    liceId: LICE_A,
    scheduledAt: at('10:05'),
    redSideId: 'reg-cat',
    redFighterName: 'Cat Duval',
    blueSideId: 'reg-dan',
    blueFighterName: 'Dan Moreau',
  }),
  match({
    id: 'a1a1a1a1-0000-4000-8000-000000000003',
    roundCode: 'TC-PA-M1',
    liceId: LICE_B,
    scheduledAt: at('11:00'),
    durationMinutes: 15,
    redSideId: 'team-lyon',
    redFighterName: 'Lyon Blades',
    blueSideId: 'team-paris',
    blueFighterName: 'Paris Fers',
    poolId: 'pool-tc-a',
    poolName: 'Pool A',
    phaseId: 'ph-tc-pool',
    tournamentId: 't-tc',
    tournamentName: 'Team Cup',
  }),
];

const ANNA = { personId: 'p-anna', personName: 'Anna Roux' };
const alone = (sideId: string, personName: string) => ({
  sideId,
  people: [{ personId: `p-${sideId}`, personName }],
});
/** Every side on a bout is named, or the board would read the list again (ruling 1138). */
const personList = {
  ...refereeMatchAssignmentsFixture,
  assignments: [],
  registrations: [],
  sides: [
    { sideId: 'reg-anna', people: [ANNA] },
    alone('reg-bea', 'Bea Klein'),
    alone('reg-cat', 'Cat Duval'),
    alone('reg-dan', 'Dan Moreau'),
    { sideId: 'team-lyon', people: [ANNA, { personId: 'p-ben', personName: 'Ben Okafor' }] },
    alone('team-paris', 'Eva Paris'),
  ],
};

const LINE = 'Anna Roux is in both Pool 1 · Longsword Open and Pool A · Team Cup at 11:00';

test.describe('the person check', () => {
  test.use({ viewport: { width: 1680, height: 1600 } });

  test("a drag that stretches a person's Pool over her team's bout warns without re-reading", async ({
    page,
  }) => {
    // The board re-reads the person list on its 30 s poll (ruling 1138). The page clock stops
    // after the board loads, so no poll lands mid-spec. A week after the fixture day, so the
    // board opens on its first day, as it does without a clock.
    const T0 = Date.parse('2026-06-13T08:00:00.000Z');
    await page.clock.install({ time: T0 });
    // Not `openDetailedGrid`: it waits on a lone LSW-P1-M1 card, and the Blocks view draws a Pool
    // as one block.
    const api = await mockApi(page, { schedule, personList });
    await page.goto(SCHEDULE_URL);
    await expect(page.getByRole('button', { name: 'Team Cup' })).toBeVisible();
    await page.getByRole('button', { name: 'Detailed grid' }).click();
    await expect(card(page, 'LSW-P1-M2')).toBeVisible();
    // From the page's own clock, which ran from T0 while the board loaded: a target behind it
    // throws ("Cannot fast-forward to the past").
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 1_000);
    const line = page.getByRole('listitem').filter({ hasText: LINE });
    await expect(line).toBeHidden();
    // A DELTA, counted once the load's own reads (StrictMode, the socket's catch-up) have landed.
    const readsBefore = await settledReadCount(api, '/referee-match-assignments');

    // Somebody else's Pool bout, to Lyon's minute on the other piste.
    const slot = await slotOfCard(page, 'TC-PA-M1', LICE_B);
    await dragCardToCell(page, 'LSW-P1-M2', LICE_A, slot);

    await expect(line).toBeVisible();
    // Derived, not fetched.
    expect(api.readCount('/referee-match-assignments')).toBe(readsBefore);
  });
});
