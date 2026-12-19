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
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-'),
  );
  return trimHyphens(slug.slice(0, EVENT_SLUG_MAX));
}
