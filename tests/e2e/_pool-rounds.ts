import { expect, type Page } from '@playwright/test';
import type { Api } from './_api';
import {
  createBracketTournament,
  FORMAT,
  ensureRoster,
  nextExchangeSequence,
  POINT_CAP,
  readBracket,
  scoreMatch,
  type Person,
} from './_bracket';
import { anOwnEvent } from './_blind';
import { runContext } from './_context';
import { resetMatch } from './_pool';
import { pressClock, pressHit } from '../pad-press';

/** The first day of `anOwnEvent`'s Event: the prepared bouts are placed on it. */
export const EVENT_DAY = '2099-08-01';

/**
 * The world of `67-pool-rounds.spec.ts`: a public club Event of its own with two pistes, and a
 * Tournament of twelve invented Fighters, seeded in order. The lower seed wins every bout the API
 * scores, so each Pool's places follow the seeds.
 */
const NAMES = [
  'Adele',
  'Basile',
  'Camille',
  'Damien',
  'Eloise',
  'Fabien',
  'Gisele',
  'Henri',
  'Isaure',
  'Joachim',
  'Kenza',
  'Leon',
];
export const FAMILY = 'Ronde';

export interface RoundsCup {
  eventId: string;
  eventSlug: string;
  slug: string;
  id: string;
  pistes: string[];
  /** Registration id → seed (1 to 12) and name. */
  seedOf: Map<string, number>;
  nameOf: Map<string, string>;
}

/** A bout of `GET tournaments/:id/pools-with-matches`, the fields this spec reads. */
export interface RoundBout {
  id: string;
  status: string;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  lice_id: string | null;
  scheduled_at: string | null;
  match_number_label: string | null;
}

export interface RoundPool {
  poolId: string;
  poolName: string;
  round: number;
  /** Its level in a round with levels (S2 part 3), null in any other. */
  tier: 'upper' | 'lower' | null;
  matches: RoundBout[];
}

/** The Event, its two pistes, the roster and the Tournament; no Pool yet. */
export async function aRoundsCup(api: Api, token: string): Promise<RoundsCup> {
  // A public `club` Event: its final ranking is read on the public site. Back to `test` after.
  const { id, slug: eventSlug } = await anOwnEvent(api, 'rounds');
  const event = { id };
  const pistes: string[] = [];
  for (const name of ['Piste 1', 'Piste 2']) {
    const lice = await api.json<{ id: string }>(
      await api.post(`events/${event.id}/lices`, { data: { name } }),
    );
    pistes.push(lice.id);
  }
  const roster = await ensureRoster(
    api,
    event.id,
    NAMES.map((givenName) => ({ givenName, familyName: FAMILY })),
  );
  const slug = `rounds-${token}`;
  const cup = await createBracketTournament(api, event.id, {
    name: `Rounds ${token}`,
    slug,
    fighters: roster,
    format: FORMAT.poolsSingle,
  });
  const seedOf = new Map<string, number>();
  const nameOf = new Map<string, string>();
  for (const [registrationId, person] of cup.personByRegistrationId) {
    seedOf.set(registrationId, roster.findIndex((p: Person) => p.id === person.id) + 1);
    nameOf.set(registrationId, `${person.givenName} ${person.familyName}`);
  }
  return { eventId: event.id, eventSlug, slug, id: cup.id, pistes, seedOf, nameOf };
}

export async function poolsOf(api: Api, tournamentId: string, round: number): Promise<RoundPool[]> {
  const pools = await api.json<RoundPool[]>(
    await api.get(`tournaments/${tournamentId}/pools-with-matches`),
  );
  return pools.filter((pool) => pool.round === round);
}

export const boutsOf = async (api: Api, tournamentId: string, round: number) =>
  (await poolsOf(api, tournamentId, round)).flatMap((pool) => pool.matches);

/** The side of the lower seed. */
export function lowerSeed(cup: RoundsCup, bout: RoundBout): 'red' | 'blue' {
  const red = cup.seedOf.get(bout.red_registration_id ?? '');
  const blue = cup.seedOf.get(bout.blue_registration_id ?? '');
  expect(red !== undefined && blue !== undefined, `bout ${bout.id} names two Fighters`).toBe(true);
  return red! < blue! ? 'red' : 'blue';
}

/** Every bout of `bouts` not completed, won by the lower seed. */
export async function scoreAll(api: Api, cup: RoundsCup, bouts: readonly RoundBout[]) {
  for (const bout of bouts) {
    if (bout.status !== 'completed')
      await scoreMatch(api, bout.id, lowerSeed(cup, bout), POINT_CAP);
  }
}

/** A completed bout fought again, the other side winning. */
export async function reverse(api: Api, bout: RoundBout, winner: 'red' | 'blue') {
  await resetMatch(api, bout.id, 'e2e pool rounds: a result corrected');
  await scoreMatch(api, bout.id, winner, POINT_CAP, await nextExchangeSequence(api, bout.id));
}

/** Round 1's Pools, each its Fighters by seed: the places the lower seed's wins give. */
export async function placesOfRoundOne(api: Api, cup: RoundsCup): Promise<string[][]> {
  return (await poolsOf(api, cup.id, 1)).map((pool) => {
    const ids = new Set(
      pool.matches.flatMap((m) => [m.red_registration_id, m.blue_registration_id]),
    );
    return [...ids]
      .filter((id): id is string => id !== null)
      .sort((a, b) => cup.seedOf.get(a)! - cup.seedOf.get(b)!);
  });
}

/** The bout of two Fighters, in the bouts given. */
export function boutOf(bouts: readonly RoundBout[], a: string, b: string): RoundBout {
  const bout = bouts.find(
    (m) =>
      (m.red_registration_id === a && m.blue_registration_id === b) ||
      (m.red_registration_id === b && m.blue_registration_id === a),
  );
  expect(bout, 'the two Fighters met in their Pool').toBeTruthy();
  return bout!;
}

/** Every bracket bout with two Fighters and no result, round by round, won by the lower seed. */
export async function playBracket(api: Api, cup: RoundsCup): Promise<void> {
  for (let pass = 0; pass < 6; pass++) {
    const open = (await readBracket(api, cup.id)).slots.filter(
      (s) => s.matchId && s.redRegistrationId && s.blueRegistrationId && s.status !== 'completed',
    );
    if (open.length === 0) return;
    for (const slot of open) {
      const red = cup.seedOf.get(slot.redRegistrationId!)!;
      const blue = cup.seedOf.get(slot.blueRegistrationId!)!;
      await scoreMatch(api, slot.matchId!, red < blue ? 'red' : 'blue', POINT_CAP);
    }
  }
}

/** The Pools page of the Tournament, on the round asked. */
export async function poolsPage(page: Page, cup: RoundsCup, round: number): Promise<void> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${cup.eventId}/pools?tournamentId=${cup.id}#configure`);
  const rounds = page.getByRole('navigation', { name: 'Pool rounds' });
  await rounds.getByRole('button', { name: `Round ${round}` }).click();
  await expect(rounds.getByRole('button', { name: `Round ${round}` })).toHaveAttribute(
    'aria-current',
    'page',
  );
}

/** The pad's controls a bout scored with no network presses (as `40-offline-bout.spec.ts`). */
export function padOf(page: Page) {
  return {
    bar: page.getByTestId('network-bar'),
    clock: page.getByTestId('clock-status'),
    primary: page.getByTestId('clock-primary-button'),
    redHit: page
      .locator('[data-testid="scoring-column"][data-side="red"]')
      .getByTestId('clean-hit-button')
      .filter({ hasText: '+2' })
      .first(),
    result: page.getByTestId('match-result-overlay'),
  };
}

/** The pad open online, its service worker in charge and holding the bout shell. */
export async function openPadOnline(page: Page, url: string): Promise<void> {
  const pad = padOf(page);
  await page.goto(url);
  await expect(pad.bar).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(pad.primary).toBeEnabled({ timeout: 30_000 });
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            Boolean(navigator.serviceWorker.controller) &&
            Boolean(await caches.match(location.pathname.replace(/[^/]+$/, '_'))),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** Start, pause, two hits of 2 for red, then "End match" early: all on the tablet. */
export async function fightOnTheTablet(page: Page): Promise<void> {
  const pad = padOf(page);
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'running');
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'halted');
  await pressHit(pad.redHit);
  await pressHit(pad.redHit);
  await page.getByTestId('clock-end-button').click();
  await page.getByTestId('end-early-confirm').click();
  await expect(pad.result).toBeVisible();
  await expect(page.getByTestId('match-result-score')).toHaveText('4 – 0');
}
