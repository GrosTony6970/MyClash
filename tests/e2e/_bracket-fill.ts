import { expect, type APIResponse } from '@playwright/test';
import type { Api } from './_api';
import {
  createBracketTournament,
  FORMAT,
  ensureRoster,
  generateBracket,
  POINT_CAP,
  readBracket,
  scoreMatch,
  type Bracket,
  type BracketTournament,
  type E2EFormat,
} from './_bracket';
import {
  createPoolTournament,
  lowerSeedColor,
  playPoolPhase,
  readPoolMatches,
  type PoolMatch,
  type PoolTournament,
} from './_pool';

/**
 * The world of `63-bracket-fill-and-size.spec.ts` and `65-bracket-seating.spec.ts`: a Tournament of
 * twelve Fighters in Pools (three of four unless told) whose bracket is made before the Pools are
 * fought, and a Tournament with no Pool. The Fighters are invented. Free of workspace imports, as
 * its siblings.
 */

/** Twelve invented Fighters, seeded in this order. */
const FIGHTERS = [
  'Ana',
  'Bruno',
  'Chloé',
  'David',
  'Elsa',
  'Félix',
  'Gaëlle',
  'Hugo',
  'Inès',
  'Jules',
  'Lina',
  'Noé',
].map((givenName) => ({ givenName, familyName: 'Remplissage' }));

/** The bracket read, with the fill choice it stores (slice 9, Call 3; no N since ruling 1393). */
export interface FilledBracket extends Bracket {
  populateSeedingMode: 'overall' | 'by-pool-place' | null;
}

export const readFilled = (api: Api, tournamentId: string) =>
  readBracket(api, tournamentId) as Promise<FilledBracket>;

/** The side of a Pool bout holding the higher seed. */
export function higherSeedColor(cup: PoolTournament, bout: PoolMatch): 'red' | 'blue' {
  const lower = lowerSeedColor(cup, bout);
  expect(lower, `bout ${bout.id} is a real pairing`).not.toBeNull();
  return lower === 'red' ? 'blue' : 'red';
}

/** The twelve Fighters in `poolCount` Pools, no bracket made and no bout fought yet. */
export async function twelveInPools(
  api: Api,
  eventId: string,
  token: string,
  poolCount: number,
): Promise<PoolTournament> {
  const fighters = await ensureRoster(api, eventId, FIGHTERS);
  return createPoolTournament(api, eventId, {
    name: `Bracket fill ${token}`,
    slug: `bracket-fill-${token}`,
    fighters,
    poolCount,
  });
}

/**
 * Three Pools of four (or `shape`), a single-elimination bracket of 8 (or `shape.qualify`)
 * generated first (as an organiser does in the morning), then every Pool bout fought by the API,
 * won by the `winner` seed: the lower one by default. Won by the higher seed, the Pool rank is the
 * reverse of the Registration seeds, so a seeding by Registration seed and a seeding by Pool rank
 * cannot agree. The last bout's automatic fill has run when its answer comes back (the scoring
 * door awaits it).
 */
export async function aPoolCup(
  api: Api,
  eventId: string,
  token: string,
  winner: 'lower' | 'higher' = 'lower',
  shape: { pools: number; qualify: number } = { pools: 3, qualify: 8 },
): Promise<PoolTournament> {
  const cup = await twelveInPools(api, eventId, token, shape.pools);
  await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: shape.qualify });
  if (winner === 'lower') {
    await playPoolPhase(api, cup);
  } else {
    for (const bout of await readPoolMatches(api, cup.id)) {
      await scoreMatch(api, bout.id, higherSeedColor(cup, bout), POINT_CAP);
    }
  }
  return cup;
}

/**
 * Six (or `count`) of the same Fighters in a Tournament with no Pool, seeded in order. Its
 * format runs a single elimination unless `format` says otherwise (S3).
 */
export async function aCupOfSix(
  api: Api,
  eventId: string,
  token: string,
  count = 6,
  format: E2EFormat = FORMAT.poolsSingle,
): Promise<BracketTournament> {
  const fighters = await ensureRoster(api, eventId, FIGHTERS.slice(0, count));
  return createBracketTournament(api, eventId, {
    name: `Bracket size ${token}`,
    slug: `bracket-size-${token}`,
    fighters,
    format,
  });
}

/** Every seed side of round 1, `seed N` → the Registration seated there (null: empty). */
export function seats(bracket: Bracket): Map<string, string | null> {
  const sides = new Map<string, string | null>();
  for (const slot of bracket.slots) {
    if (slot.round !== 1) continue;
    if (/^seed \d+$/.test(slot.source_a_ref ?? '')) {
      sides.set(slot.source_a_ref!, slot.redRegistrationId);
    }
    if (/^seed \d+$/.test(slot.source_b_ref ?? '')) {
      sides.set(slot.source_b_ref!, slot.blueRegistrationId);
    }
  }
  return sides;
}

/** How many seed sides hold a Fighter. */
export const seatedCount = (bracket: Bracket) =>
  [...seats(bracket).values()].filter((registration) => registration !== null).length;

/** A refusal of Generate: its status and its problem body. */
export interface GenerateAnswer {
  status: number;
  body: { code?: string; details?: Record<string, unknown> };
}

/** `POST generate-bracket`, its answer kept whatever the status. */
export async function generateAnswer(
  api: Api,
  tournamentId: string,
  data: Record<string, unknown>,
): Promise<GenerateAnswer> {
  const res: APIResponse = await api.post(`tournaments/${tournamentId}/generate-bracket`, { data });
  const body = (await res.json().catch(() => ({}))) as GenerateAnswer['body'];
  return { status: res.status(), body };
}

/** The round-1 slot whose red side is `seed n`, read from the bracket. */
export function slotOfSeed(bracket: Bracket, n: number) {
  const slot = bracket.slots.find((s) => s.round === 1 && s.source_a_ref === `seed ${n}`);
  expect(slot, `no round-1 slot opens with seed ${n}`).toBeTruthy();
  return slot!;
}
