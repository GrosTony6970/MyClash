/**
 * A merge undone after the survivor was erased (operator ruling 1262). An erasure stamps
 * `account_deleted_at` on the merged-away profile too (`apps/api/src/modules/privacy/erasure-reach.ts`).
 * The revert makes the profile unmerged again, and must leave the stamp, which is what hides it, and
 * give it no account.
 */
import { P, U, lastMerge, merge, revert, scenarioCheck } from './merge-probe-fixture.mjs';

export async function erasedDuplicateStaysErased(tx) {
  await scenarioCheck(
    tx,
    'a profile erased while merged away stays erased after a revert',
    { merged_into_id: null, erased: true, claim: null, photo_url: null, hema_ratings_id: null },
    async (q) => {
      await merge(q, P.source, P.target);
      // What the erasure of the survivor's account writes: the duplicate, then the survivor.
      await q`UPDATE global_persons SET photo_url = NULL, hema_ratings_id = NULL,
          account_deleted_at = now() WHERE id IN (${P.source}, ${P.target})`;
      await q`UPDATE global_persons SET claimed_by_user_id = NULL
        WHERE claimed_by_user_id = ${U.lea}`;
      await revert(q, (await lastMerge(q, P.source)).id);
      const [row] = await q`SELECT merged_into_id, account_deleted_at IS NOT NULL AS erased,
          claimed_by_user_id AS claim, photo_url, hema_ratings_id
        FROM global_persons WHERE id = ${P.source}`;
      return row;
    },
  );
}
