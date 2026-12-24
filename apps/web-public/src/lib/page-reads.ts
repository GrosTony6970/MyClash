import { cache } from 'react';

/**
 * Did every read of the page being drawn come? For the pages the phone keeps (`KEPT` in `public/sw.js`): a
 * page drawn while the API was down looks like a normal one, with "no Tournaments yet", and must not take
 * the place of a good copy.
 *
 * A loader that turns a failed read into nothing calls `readFailed()` there. The page draws
 * `<WholePage />` only when `everyReadCame()`, asked after its last read. `cache` gives each request its
 * own answer. On the server only.
 */
const reads = cache(() => ({ failed: false }));

export function readFailed(): void {
  reads().failed = true;
}

export function everyReadCame(): boolean {
  return !reads().failed;
}
