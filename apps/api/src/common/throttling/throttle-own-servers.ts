import type { ExecutionContext } from '@nestjs/common';
import { trustOneLocalProxy } from '../trust-proxy';
import { isThrottleWhitelisted } from './throttle-whitelist';

interface Caller {
  method?: string;
  headers: Record<string, unknown>;
  socket?: { remoteAddress?: string };
}

/**
 * A read that one of our own servers makes to draw a page (`API_URL_INTERNAL`), for all its visitors: they all
 * come from one address, the container's. Counted, they shared one limit of 120 a minute, and the 121st page
 * view in a minute failed for everybody (ruling 1764).
 *
 * Such a read comes from a local address and with no X-Forwarded-For. Behind Traefik nobody outside can
 * look the same: it is the only door to the API, and writes that header on every request it lets through
 * (`check-infra-review.mjs` holds both). A write is counted
 * whoever sends it: no server of ours writes for a visitor.
 */
function isOwnServerRead(context: ExecutionContext): boolean {
  const { method, headers, socket } = context.switchToHttp().getRequest<Caller>();
  if (method !== 'GET' || headers['x-forwarded-for'] !== undefined) return false;
  return trustOneLocalProxy(socket?.remoteAddress, 0);
}

/** Who the `global` limit leaves alone. Its own `skipIf` replaces the module's, so the whitelist is asked here. */
export function skipGlobalThrottle(context: ExecutionContext): boolean {
  return isThrottleWhitelisted(context) || isOwnServerRead(context);
}
