/**
 * An Event's web address (`events.slug`, `/e/<slug>`): a slug (`./slug`) of at most
 * `EVENT_SLUG_MAX` characters, for the new-Event form and for Claude (slice S3).
 */

import { slugFromName, trimSlugHyphens } from './slug';

/** The longest web address an Event takes: the API's create and update schemas use it. */
export const EVENT_SLUG_MAX = 100;

/**
 * The web address made from an Event's name: `slugFromName` cut at `EVENT_SLUG_MAX`. A name with
 * no letter or digit gives `''`: the caller asks for an address.
 */
export function eventSlugFromName(name: string): string {
  return slugFromName(name, EVENT_SLUG_MAX);
}

/**
 * `base`, a hyphen and `suffix`, within `EVENT_SLUG_MAX`: `base` is cut to make room, and a hyphen
 * the cut left at its end trimmed. A suggestion (`open-2027-lyon-hema`) and a restored copy's
 * address (`open-2027-restored-1a2b3c4d`) are made with it. An empty `base` gives `suffix` alone.
 */
export function eventSlugWithSuffix(base: string, suffix: string): string {
  const head = trimSlugHyphens(base.slice(0, Math.max(EVENT_SLUG_MAX - suffix.length - 1, 0)));
  return head ? `${head}-${suffix}` : suffix;
}
