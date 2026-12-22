import { SetMetadata, type CustomDecorator, type ExecutionContext } from '@nestjs/common';
import { requestAccount } from './throttle-by-account';
import { isThrottleWhitelisted } from './throttle-whitelist';

/** Name of the account-keyed throttler that counts looks at a HEMA Ratings page (in AppModule). */
export const HEMA_MEDALS_THROTTLER = 'hema-medals';

const THROTTLE_HEMA_MEDALS = 'throttle:hema-medals';

/**
 * Opts a route into the HEMA Ratings medal throttler: each call downloads a whole page from
 * hemaratings.com. Keyed on the account like `ThrottleFightBookQrMint`, in a bucket of its own.
 * Every configured throttler runs on every route; this one skips anything without the marker.
 */
export const ThrottleHemaMedals = (): CustomDecorator => SetMetadata(THROTTLE_HEMA_MEDALS, true);

export function skipHemaMedalsThrottle(context: ExecutionContext): boolean {
  // A per-throttler skipIf replaces the module-level one, so the whitelist is asked here too.
  if (isThrottleWhitelisted(context)) return true;
  if (Reflect.getMetadata(THROTTLE_HEMA_MEDALS, context.getHandler()) !== true) return true;
  // No account: the route answers 401, and requests with no login must not share one bucket.
  return requestAccount(context.switchToHttp().getRequest()) === '';
}
