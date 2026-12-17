/**
 * "Fighter by Fighter" at the armoury (armoury plan, Task 4.1): the organiser opens the full
 * screen, the first Fighter's "Roll" has the focus, Enter rolls, and the dice says her face; then
 * "Next" has the focus. Axe runs on the open screen before and after the roll.
 *
 * The API is stubbed: every read the page and the organiser shell make is answered here. Call 1
 * holds one bout, Lyon A (Anna, Ben) against Dijon B (Xavier, Yann).
 */
import { test, expect, type Page } from '@playwright/test';
import { expectNoCriticalAxeViolations, waitForPageMain } from './helpers';
import { EVENT_ID, ORG_SLUG, eventFixture, meFixture } from '../drag/schedule-grid.fixture';

const ADMIN = 'http://localhost:3003';
const ORG_ID = '77777777-7777-4777-8777-777777777777';
const TID = 'a1a1a1a1-b2b2-4c3c-8d4d-e5e5e5e5e5e5';
const ARMOURY = `/api/v1/tournaments/${TID}/armoury`;
const CALL_ID = 'c1c1c1c1-b2b2-4c3c-8d4d-e5e5e5e5e5e5';
const MATCH_ID = 'b1b1b1b1-b2b2-4c3c-8d4d-e5e5e5e5e5e5';
const STOCK = [
  { name: 'Longsword', count: 2 },
  { name: 'Rapier', count: 2 },
];

const seat = (team: 'lyon' | 'dijon', number: number, memberName: string, order: number) => ({
  key: `${MATCH_ID}:${team}:${number}`,
  matchId: MATCH_ID,
  teamId: team,
  teamName: team === 'lyon' ? 'Lyon A' : 'Dijon B',
  number,
  memberName,
  order,
  initiative: [] as number[],
  weapon: null,
});
const SEATS = [
  seat('lyon', 1, 'Anna', 1),
  seat('lyon', 2, 'Ben', 2),
  seat('dijon', 1, 'Xavier', 3),
  seat('dijon', 2, 'Yann', 4),
];
const CALL = {
  id: CALL_ID,
  startedAt: '2026-12-17T10:00:00.000Z',
  closedAt: null,
  seen: 0,
  bouts: [{ matchId: MATCH_ID, redTeamId: 'lyon', blueTeamId: 'dijon', replaced: false }],
  seats: SEATS,
  rolls: [] as unknown[],
  stock: STOCK,
};
/** The answer to Anna's press: her face is 17. */
const ANNA_ROLLED = {
  ...CALL,
  seen: 1,
  seats: SEATS.map((s, at) => (at === 0 ? { ...s, initiative: [17] } : s)),
  rolls: [
    {
      seq: 1,
      matchId: MATCH_ID,
      teamId: 'lyon',
      number: 1,
      kind: 'initiative',
      fixesSeq: null,
      face: 17,
      faces: 20,
      weapon: null,
      typed: false,
    },
  ],
};

const READS: Record<string, unknown> = {
  '/api/v1/me': meFixture,
  [`/api/v1/organizations/slug/${ORG_SLUG}`]: { id: ORG_ID, slug: ORG_SLUG, name: 'Test Org' },
  [`/api/v1/organizations/${ORG_ID}/events`]: [eventFixture],
  [`/api/v1/events/${EVENT_ID}`]: eventFixture,
  [`/api/v1/events/${EVENT_ID}/tournaments`]: [
    {
      id: TID,
      name: 'Team Mixed',
      status: 'draft',
      color: 'red',
      entrant_kind: 'team',
      team_default_size: 2,
      armoury: STOCK,
    },
  ],
  [ARMOURY]: {
    stock: STOCK,
    calls: [{ id: CALL_ID, startedAt: CALL.startedAt, closedAt: null, matchIds: [MATCH_ID] }],
    teams: [
      { id: 'lyon', name: 'Lyon A', size: 2 },
      { id: 'dijon', name: 'Dijon B', size: 2 },
    ],
  },
  [`${ARMOURY}/calls/${CALL_ID}`]: CALL,
  [`/api/v1/tournaments/${TID}/bracket`]: null,
  '/api/v1/public/feature-flags': {
    maintenanceBanner: { enabled: false, message: null, severity: null },
    realtimeDisabled: false,
    timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
    serverNowIso: new Date().toISOString(),
  },
};

async function openArmoury(page: Page) {
  // Reduced motion: the dice shows the saved face at once, no animation to wait out.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Anything else the shell asks for answers an empty list: an unanswered read stalls the page.
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST' && path === `${ARMOURY}/calls/${CALL_ID}/rolls`) {
      return route.fulfill({ json: ANNA_ROLLED });
    }
    return route.fulfill({ json: path in READS ? READS[path] : [] });
  });
  await page.goto(`${ADMIN}/org/${ORG_SLUG}/events/${EVENT_ID}/armoury`);
  await waitForPageMain(page);
}

test('the full-screen roll: axe clean, "Roll" then "Next" take the focus, Enter rolls', async ({
  page,
}) => {
  await openArmoury(page);
  await page.getByRole('button', { name: 'Fighter by Fighter' }).click();

  const screen = page.getByRole('dialog', { name: 'Fighter by Fighter' });
  await expect(screen.getByTestId('roll-fighter')).toHaveText('Anna (1)');
  const roll = screen.getByRole('button', { name: 'Roll', exact: true });
  await expect(roll).toBeFocused();
  await expectNoCriticalAxeViolations(page);

  await page.keyboard.press('Enter');
  await expect(screen.getByTestId('dice-face')).toHaveText('17');
  await expect(screen.getByTestId('dice-said')).toHaveText('17');
  await expect(screen.getByRole('button', { name: 'Next' })).toBeFocused();
  await expectNoCriticalAxeViolations(page);

  await screen.getByRole('button', { name: 'Back to the list' }).click();
  await expect(screen).toBeHidden();
  await expect(page.getByRole('button', { name: 'Fighter by Fighter' })).toBeFocused();
});
