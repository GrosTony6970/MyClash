/**
 * Pure helper that resolves "which pools are mine" on the personal-space Pool
 * List, from the public standings payload + the viewer's own `/me/events`
 * assignments. No `'use client'`, no i18n, no React — structurally typed so it
 * stays decoupled from the API/me types and is trivially unit-testable.
 *
 * The viewer's identity is matched by the same stable display fields the
 * fighter overlay already uses (no extra public IDs):
 *   - fighter pool: a pool whose members include `highlightSideId`, her side key: her
 *     Registration, or her team in a team Tournament (ruling 1137).
 *   - referee pool/row: a `refereeOf` entry whose `tournamentName` + `poolName`
 *     resolve to a pool here; the footer row matches on `role` and on her own name, for two
 *     people may hold one role of a Pool.
 */

import { refereeRowKey } from '@myclash/ui';

interface RefereeAssignmentLike {
  tournamentName: string | null;
  poolName: string | null;
  role: string | null;
  refereeName: string | null;
}

interface PoolLike {
  id: string;
  name: string;
  /** Each seat's side key (`sideKey`): a Fighter's Registration, or a team. */
  members: { sideId: string }[];
  /** Its pool round (S2 part 2); none reads as round 1. */
  round?: number;
}

export interface SelfPoolHighlightInput {
  refereeOf: RefereeAssignmentLike[];
  /** Display name of the tournament being viewed (scopes `refereeOf`). */
  tournamentName: string;
  pools: PoolLike[];
  /** The viewer's side key in this tournament (her Registration or her team); null when referee-only. */
  highlightSideId: string | null;
}

export interface SelfPoolHighlight {
  /** Pool ids to ring: the fighting pool ∪ every refereed pool (deduped). */
  ringPoolIds: string[];
  /** `refereeRowKey`s identifying the viewer's referee footer rows. */
  refereeRowKeys: string[];
  /** Scroll target on landing: the fighting pool first, else the first refereed pool. */
  scrollTargetPoolId: string | null;
}

/** Build the Pool List self-highlight from the viewer's roles in this tournament. */
export function buildSelfPoolHighlight(input: SelfPoolHighlightInput): SelfPoolHighlight {
  const { refereeOf, tournamentName, pools, highlightSideId } = input;

  // Fighting pool — her Pool of the last pool round she sits in (a Fighter of round 2 sits in
  // round 1 too).
  const fighterPoolId = highlightSideId
    ? (pools
        .filter((p) => p.members.some((m) => m.sideId === highlightSideId))
        .reduce<PoolLike | null>(
          (last, p) => (!last || (p.round ?? 1) > (last.round ?? 1) ? p : last),
          null,
        )?.id ?? null)
    : null;

  // Refereed pools — scope `refereeOf` to this tournament, resolve each to a
  // pool here by name (pool names are unique within a tournament), in pool
  // display order so the scroll target is deterministic.
  const myDuties = new Map<string, RefereeAssignmentLike[]>(); // poolName -> duties
  for (const r of refereeOf) {
    if (r.tournamentName !== tournamentName || !r.poolName) continue;
    myDuties.set(r.poolName, [...(myDuties.get(r.poolName) ?? []), r]);
  }

  const refereePoolIds: string[] = [];
  const refereeRowKeys: string[] = [];
  for (const pool of pools) {
    const duties = myDuties.get(pool.name);
    if (!duties) continue;
    refereePoolIds.push(pool.id);
    // One duty per bout when the Pool is held bout by bout: one key.
    const keys = duties.map((duty) => refereeRowKey(pool.id, duty.role, duty.refereeName));
    refereeRowKeys.push(...new Set(keys));
  }

  // Ring set = fighting pool ∪ refereed pools (deduped, fighter first).
  const ringPoolIds = [...new Set([...(fighterPoolId ? [fighterPoolId] : []), ...refereePoolIds])];

  const scrollTargetPoolId = fighterPoolId ?? refereePoolIds[0] ?? null;

  return { ringPoolIds, refereeRowKeys, scrollTargetPoolId };
}
