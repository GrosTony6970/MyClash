import { expect, type APIResponse } from '@playwright/test';
import type { Api } from './_api';
import {
  createBracketTournament,
  ensureRoster,
  generateBracket,
  readBracket,
  type Bracket,
  type BracketTournament,
} from './_bracket';
import { createPoolTournament, playPoolPhase, type PoolTournament } from './_pool';

/**
 * The world of `63-bracket-fill-and-size.spec.ts`: a Tournament of twelve Fighters in three Pools
 * of four whose bracket of 8 is made before the Pools are fought, and a Tournament of six with no
 * Pool. The Fighters are invented. Free of workspace imports, as its siblings.
 */

/** Twelve invented Fighters, seeded in this order; the lower seed wins every Pool bout. */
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

/** The bracket read, with the fill choice it stores (slice 9, Call 3). */
export interface FilledBracket extends Bracket {
  populateSeedingMode: 'overall' | 'top-n-per-pool' | null;
  populateTopNPerPool: number | null;
}

export const readFilled = (api: Api, tournamentId: string) =>
  readBracket(api, tournamentId) as Promise<FilledBracket>;

/**
 * Three Pools of four, a single-elimination bracket of 8 generated first (as an organiser does in
 * the morning), then every Pool bout fought by the API. The last bout's automatic fill has run when
 * its answer comes back (the scoring door awaits it).
 */
export async function aPoolCup(api: Api, eventId: string, token: string): Promise<PoolTournament> {
  const fighters = await ensureRoster(api, eventId, FIGHTERS);
  const cup = await createPoolTournament(api, eventId, {
    name: `Bracket fill ${token}`,
    slug: `bracket-fill-${token}`,
    fighters,
    poolCount: 3,
  });
  await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: 8 });
  await playPoolPhase(api, cup);
  return cup;
}

/** Six of the same Fighters in a Tournament with no Pool. */
export async function aCupOfSix(
  api: Api,
  eventId: string,
  token: string,
): Promise<BracketTournament> {
  const fighters = await ensureRoster(api, eventId, FIGHTERS.slice(0, 6));
  return createBracketTournament(api, eventId, {
    name: `Bracket size ${token}`,
    slug: `bracket-size-${token}`,
    fighters,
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
