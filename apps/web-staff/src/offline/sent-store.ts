/**
 * The bound on the hits the server took that `synced` keeps for the swap counter of Exchanges
 * (`sent-rows.ts`, ruling 1294, review FX1 M1). `markSynced` writes a body; this takes it away once
 * no read counts it again, so the store keeps no hit's body for ever.
 */
import { db } from './db';
import { tabletTime } from './press-age';
import type { SentRow } from './sent-rows';

/**
 * Drop the bodies of kept hits no read counts again (`spentOf`). The race is a resend of the same
 * hit filed since (`markSynced` writes a fresh body and stamp): only the body kept under the stamp
 * `spentOf` read goes, in one write transaction.
 *
 * A store that refuses the drop costs the bound, never a count (`sentHitsOnScreen` counts the hit no
 * more): it is said on the console (review FX2 M-A), and never thrown at the screen.
 */
export async function dropSent(spent: readonly SentRow[]): Promise<void> {
  if (spent.length === 0) return;
  const { origin } = tabletTime();
  await db
    .transaction('rw', db.synced, async () => {
      for (const { clientUuid, at } of spent) {
        const row = await db.synced.get(clientUuid);
        if (row?.sentAt?.page !== at || row.sentAt.origin !== origin) continue;
        await db.synced.update(clientUuid, { sent: undefined, sentAt: undefined });
      }
    })
    .catch((err: unknown) => {
      console.warn('[pad] the sent hits could not be dropped from the tablet', err);
    });
}
