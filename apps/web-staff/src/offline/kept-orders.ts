/**
 * The bout's declared pair the tablet keeps (slice 5, Calls 23 and 25): both teams' Orders, as the
 * server answered them, in `reads` under `orders/<matchId>`. The ONE copy on the tablet: the bout's
 * kept copy holds none (`keepBoutsAskedAt` moves it here), and no screen reads `match.orders`.
 *
 * THE RACE. A pair is kept by the time of the read that brought it, `keepBoutsAskedAt`'s rule: a
 * read asked at T writes its answer over a value kept from an ask at or before T, never over one of
 * a later ask. An explicit `null` (no pair: none declared, or voided by a re-fill that cleared a
 * side) is an answer and erases; `'unknown'` (the pair not read) and an absent key (a server before
 * slice 5) say nothing and write nothing. The send's answer is kept with the time it arrived (T8):
 * the server committed before it, so a read asked earlier, even during the send, writes nothing
 * over it.
 */
import type { DeclaredOrders, DeclaredOrdersAnswer } from '@myclash/types/lineups';
import { db } from './db';

/** Where the pair lives in `reads`. */
export const keptOrdersKey = (matchId: string) => `orders/${matchId}`;

/**
 * Keeps the pair (or the `null`) a read asked at `askedAt` brought for the bout, inside the
 * caller's transaction on `reads` when there is one (Dexie joins it), its own otherwise.
 */
export async function keepOrdersIn(
  matchId: string,
  answer: DeclaredOrdersAnswer | undefined,
  askedAt: number,
): Promise<void> {
  if (answer === undefined || answer === 'unknown') return;
  const path = keptOrdersKey(matchId);
  await db.transaction('rw', db.reads, async () => {
    const held = await db.reads.get(path);
    if (held && held.fetchedAt > askedAt) return;
    await db.reads.put({ path, body: answer, fetchedAt: askedAt });
  });
}

/**
 * Are a pair's teams (`pairTeamIds`) the bout's two teams now (`teamIds`)? Compared as a set: a
 * pair lists its teams by team id, not by colour. The one test of a kept pair and a queued one.
 */
export function isPairOf(pairTeamIds: readonly string[], teamIds: readonly string[]): boolean {
  const sides = new Set(teamIds);
  const held = new Set(pairTeamIds);
  return sides.size === 2 && held.size === 2 && [...sides].every((id) => held.has(id));
}

/**
 * Does a stored pair hold teams whose places each carry a number? The one guard of a kept pair and
 * a queued one (T9 review P2-3): the store or a server this pad does not know can hold another
 * shape, and a throw here would stop the bout's Start, "Change fighter" and swap due.
 */
export function isPairShape(value: unknown): value is { teams: { places: unknown[] }[] } {
  const teams = (value as { teams?: unknown } | null | undefined)?.teams;
  const isPlace = (place: unknown) =>
    typeof (place as { position?: unknown } | null)?.position === 'number';
  return (
    Array.isArray(teams) &&
    teams.every((team: { places?: unknown } | null) => {
      const places = team?.places;
      return Array.isArray(places) && places.every(isPlace);
    })
  );
}

/**
 * The pair the tablet keeps for the bout, when its two teams are `teamIds`, the bout's two teams
 * now (`isPairOf`); else null: none kept, no pair, a damaged one, or a pair of other teams (a
 * re-fill since, until the next read says so).
 */
export async function keptPairOf(
  matchId: string,
  teamIds: readonly string[],
): Promise<DeclaredOrders | null> {
  const pair = (await db.reads.get(keptOrdersKey(matchId)))?.body as DeclaredOrders | null;
  if (!isPairShape(pair)) return null;
  const teams = pair.teams.map((team) => team.teamId);
  return isPairOf(teams, teamIds) ? pair : null;
}
