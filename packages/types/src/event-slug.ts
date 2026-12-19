/**
 * An Event's web address (`events.slug`, `/e/<slug>`): lowercase letters, digits and hyphens.
 * One owner of how a name becomes one, for the new-Event form and for Claude (slice S3).
 */

/** The longest web address an Event takes: the API's create and update schemas use it. */
export const EVENT_SLUG_MAX = 100;

const trimHyphens = (slug: string): string => slug.replace(/^-+|-+$/g, '');

/**
 * The web address made from an Event's name: accents dropped, every run of other characters one
 * hyphen, no hyphen at either end, cut at `EVENT_SLUG_MAX` (and a hyphen the cut left at the end
 * trimmed too). A name with no letter or digit gives `''`: the caller asks for an address.
 */
export function eventSlugFromName(name: string): string {
  const slug = trimHyphens(
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-'),
  );
  return trimHyphens(slug.slice(0, EVENT_SLUG_MAX));
}

/**
 * `base`, a hyphen and `suffix`, within `EVENT_SLUG_MAX`: `base` is cut to make room, and a hyphen
 * the cut left at its end trimmed. A suggestion (`open-2027-lyon-hema`) and a restored copy's
 * address (`open-2027-restored-1a2b3c4d`) are made with it. An empty `base` gives `suffix` alone.
 */
export function eventSlugWithSuffix(base: string, suffix: string): string {
  const head = trimHyphens(base.slice(0, Math.max(EVENT_SLUG_MAX - suffix.length - 1, 0)));
  return head ? `${head}-${suffix}` : suffix;
}
