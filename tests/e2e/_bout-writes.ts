import { expect, type APIResponse } from '@playwright/test';
import type { Api } from './_api';
import { boutState, liveForfeit, type ForfeitRecord } from './_team-out';

/**
 * The Pool writers and the out entrants' follow (slice 9, rulings 1375, 1378), for
 * `64-pool-writers-out.spec.ts`: a seat added or removed, a bout made by hand, each answer read
 * for its `outFollowFailed`; a bout's state and its live record (`boutState`, `liveForfeit` of
 * `_team-out.ts`); a record voided by hand (`PATCH match-forfeits/:id/void`). Everything
 * goes through the API: the spec runs where no database is reachable. Deliberately free of
 * workspace-package imports, like its siblings.
 */

/** A Pool of `GET tournaments/:id/pools`: its seats by side key (a team's id, a Registration's). */
export interface PoolSeats {
  id: string;
  name: string;
  members: Array<{ sideId: string }>;
}

/** Round 1's Pool phase of a Tournament and its Pools, in their order. */
export async function poolsOf(
  api: Api,
  tournamentId: string,
): Promise<{ phaseId: string; pools: PoolSeats[] }> {
  const read = await api.json<{
    rounds: Array<{ round: number; phaseId: string }>;
    pools: Array<PoolSeats & { round: number }>;
  }>(await api.get(`tournaments/${tournamentId}/pools`));
  const first = read.rounds.find((r) => r.round === 1);
  if (!first) throw new Error(`Tournament ${tournamentId} has no Pool phase`);
  return { phaseId: first.phaseId, pools: read.pools.filter((pool) => pool.round === 1) };
}

/** The side keys seated in a Pool, sorted. */
export const seatsOf = (pool: PoolSeats) => pool.members.map((member) => member.sideId).sort();

/**
 * A writer's answer: taken, and the follow of the out entrants after it did not fail (Call 27).
 * The field is always there, so a missing one reds too.
 */
async function followed<T>(api: Api, res: Promise<APIResponse>, what: string): Promise<T> {
  const body = await api.json<T & { outFollowFailed?: unknown }>(await res);
  expect(body.outFollowFailed, `${what}: outFollowFailed`).toBe(false);
  return body;
}

/** A team seated in a Pool, or moved there (`POST pools/:poolId/members`). */
export const seatTeam = (api: Api, poolId: string, teamId: string) =>
  followed(api, api.post(`pools/${poolId}/members`, { data: { teamId } }), 'the seat');

/** A seat taken out of a Pool (`DELETE pools/:poolId/members/:entrantId`). */
export const unseat = (api: Api, poolId: string, entrantId: string) =>
  followed(api, api.delete(`pools/${poolId}/members/${entrantId}`), 'the seat removal');

/** A bout made by hand in a Pool (`POST phases/:phaseId/matches`): the new bout's id. */
export async function boutByHand(
  api: Api,
  where: { phaseId: string; poolId: string },
  red: string,
  blue: string,
): Promise<string> {
  const made = await followed<{ id: string }>(
    api,
    api.post(`phases/${where.phaseId}/matches`, {
      data: { ...where, redRegistrationId: red, blueRegistrationId: blue },
    }),
    'the bout made by hand',
  );
  return made.id;
}

/** A bout as the server says it now: its status, and its live record or null. */
export async function boutNow(
  api: Api,
  matchId: string,
): Promise<{ status: string; record: ForfeitRecord | null }> {
  const { status } = await boutState(api, matchId);
  return { status, record: await liveForfeit(api, matchId) };
}

/** A record voided by hand: the bout goes back as it was. */
export async function voidRecord(api: Api, recordId: string): Promise<void> {
  await api.ok(await api.patch(`match-forfeits/${recordId}/void`, {}));
}
