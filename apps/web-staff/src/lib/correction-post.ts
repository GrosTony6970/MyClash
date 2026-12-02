import type { ApiResult } from '@myclash/api-client';

/**
 * One correction of the drawer, sent straight to the server, and what follows a 2xx: `afterOk`
 * first, awaited, then `onDone`, which reads the bout again. The Reset voids the kept line-ups as
 * its `afterOk` (ruling 1203): run after `onDone`, the reads it starts could land before the void,
 * and a read that fails would leave the cancelled line-up on the screen.
 *
 * A store that refuses the step costs that step only: the server took the correction, and the
 * screen must still be read again. The failure is written to the console, as the pad's other
 * store failures are: a Reset whose void failed leaves the cancelled line-up on the tablet.
 */
export async function postCorrection<T>(
  send: () => Promise<ApiResult<T>>,
  afterOk: (() => Promise<void>) | undefined,
  onDone: () => void,
): Promise<ApiResult<T>> {
  const result = await send();
  if (!result.ok) return result;
  await afterOk?.().catch((err: unknown) => {
    console.error('[pad] a step after a correction the server took could not be written', err);
  });
  onDone();
  return result;
}
