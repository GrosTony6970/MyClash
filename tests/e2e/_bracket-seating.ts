import { expect, type Page } from '@playwright/test';
import type { Api } from './_api';
import {
  nextExchangeSequence,
  POINT_CAP,
  scoreMatch,
  seedMap,
  seedOfRef,
  type Bracket,
  type BracketSlot,
} from './_bracket';
import { higherSeedColor, readFilled, type FilledBracket } from './_bracket-fill';
import { runContext } from './_context';
import {
  readPoolMatches,
  readPoolStandings,
  resetMatch,
  type PoolMatch,
  type PoolTournament,
} from './_pool';

/**
 * The steps of `65-bracket-seating.spec.ts` (slice 10). Its worlds are those of
 * `_bracket-fill.ts` (`aPoolCup`, `twelveInPools`, `aCupOfSix`): the Fighters are invented. Free
 * of workspace imports, as its siblings.
 */

/** The bracket read with the strategy it stores, and its first-round places that hold nobody. */
export interface SeatingBracket extends FilledBracket {
  seedingStrategy: string;
  emptySeats: number;
}

export const readSeating = (api: Api, tournamentId: string) =>
  readFilled(api, tournamentId) as Promise<SeatingBracket>;

/** The organiser swaps the two Fighters of a round-1 slot by hand (the bracket page's override). */
export async function swapSides(api: Api, slot: BracketSlot): Promise<void> {
  await api.ok(
    await api.patch(`bracket-slots/${slot.id}`, {
      data: { registrationAId: slot.blueRegistrationId, registrationBId: slot.redRegistrationId },
    }),
  );
}

/**
 * One fought Pool bout (the higher seed won them all) put back in play and fought again, the same
 * winner: its answer comes back once the automatic re-fill has run.
 */
export async function refightPoolBout(api: Api, cup: PoolTournament): Promise<void> {
  const bout = (await readPoolMatches(api, cup.id)).find((m) => m.status === 'completed')!;
  await resetMatch(api, bout.id, 'e2e bracket seating: the same result again');
  const sequence = await nextExchangeSequence(api, bout.id);
  await scoreMatch(api, bout.id, higherSeedColor(cup, bout), POINT_CAP, sequence);
}

/**
 * The bracket page of one Tournament (specs 34, 62, 63 and 65), in the run's Event unless the
 * spec made its own (`eventId`).
 */
export async function bracketPage(
  page: Page,
  tournamentId: string,
  eventId = runContext().eventId,
): Promise<void> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${eventId}/bracket?tournamentId=${tournamentId}`);
}

/** "Re-seed Round 1" on the bracket page with `strategy` ("Standard" is `snake`), applied. */
export async function reseedOnScreen(page: Page, tournamentId: string, strategy: string) {
  await bracketPage(page, tournamentId);
  await page.getByRole('button', { name: 'Re-seed Round 1', exact: true }).click({
    timeout: 30_000,
  });
  const dialog = page.getByRole('dialog', { name: 'Re-seed Round 1' });
  await dialog.getByRole('combobox').selectOption(strategy);
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByText('Round 1 reseeded.')).toBeVisible({ timeout: 30_000 });
}

/**
 * The organiser's "Auto-populate bracket" by API (the button's door): the stored fill choice, or
 * the one `data` names.
 */
export async function populate(
  api: Api,
  tournamentId: string,
  data: { seedingMode?: 'overall' | 'by-pool-place' } = {},
): Promise<void> {
  await api.ok(await api.post(`tournaments/${tournamentId}/populate-bracket`, { data }));
}

/** Each Pool's rows, best first, in the Pool order the fill reads; and each entrant's Pool. */
export async function poolsOf(api: Api, tournamentId: string) {
  const pools = await readPoolStandings(api, tournamentId);
  const poolOf = new Map<string, string>();
  for (const pool of pools) for (const row of pool.rows) poolOf.set(row.entrantId, pool.poolId);
  return { pools, poolOf };
}

/** The Registrations seated on a seed side of rounds 0 and 1. */
export const seatedIds = (bracket: Bracket) => new Set(seedMap(bracket).keys());

/** The places of the bracket: its seed sides in rounds 0 and 1, held or not. */
export const placeCount = (bracket: Bracket) =>
  bracket.slots
    .filter((s) => s.round <= 1)
    .flatMap((s) => [s.source_a_ref, s.source_b_ref])
    .filter((ref) => seedOfRef(ref) !== null).length;

/** The round-1 bouts whose two sides are seeds: `[red, blue]`, each null when empty. */
export const seedBouts = (bracket: Bracket) =>
  bracket.slots
    .filter(
      (s) =>
        s.round === 1 && seedOfRef(s.source_a_ref) !== null && seedOfRef(s.source_b_ref) !== null,
    )
    .map((s) => [s.redRegistrationId, s.blueRegistrationId] as const);

/** The organiser removes a Fighter from her Pool (the Pools page's Remove), before any bout. */
export async function removeFromPool(api: Api, cup: PoolTournament, registrationId: string) {
  const pools = await api.json<Array<{ poolId: string; matches?: PoolMatch[] }>>(
    await api.get(`tournaments/${cup.id}/pools-with-matches`),
  );
  const pool = pools.find((p) =>
    (p.matches ?? []).some((m) =>
      [m.red_registration_id, m.blue_registration_id].includes(registrationId),
    ),
  );
  expect(pool, 'she has bouts in a Pool').toBeTruthy();
  await api.ok(await api.delete(`pools/${pool!.poolId}/members/${registrationId}`));
}

/** The Registration of the Fighter named `givenName`. */
export function registrationOf(cup: PoolTournament, givenName: string): string {
  const person = cup.fighters.find((f) => f.givenName === givenName);
  expect(person, `no Fighter ${givenName}`).toBeTruthy();
  return cup.registrationIdByPersonId.get(person!.id)!;
}

/** The Registration seated at `seed n` in rounds 0 and 1. */
export function holderOfSeed(bracket: Bracket, n: number): string {
  const holder = [...seedMap(bracket)].find(([, seed]) => seed === n)?.[0];
  expect(holder, `nobody holds seed ${n}`).toBeTruthy();
  return holder!;
}

/** The slot of `round`, `position`. */
export function slotAt(bracket: Bracket, round: number, position: number) {
  const slot = bracket.slots.find((s) => s.round === round && s.position === position);
  expect(slot, `no slot R${round}P${position}`).toBeTruthy();
  return slot!;
}

/** A Start of the bout by its clock (the pad's door), its status and its problem `code`. */
export async function startAnswer(api: Api, matchId: string) {
  const res = await api.post(`matches/${matchId}/clock`, { data: { action: 'start' } });
  const body = (await res.json().catch(() => ({}))) as { code?: string };
  return { status: res.status(), code: body.code };
}
