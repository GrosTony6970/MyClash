/** Puts the id of a gesture on the address of one of its requests. */
export type InGesture = (url: string) => string;

/**
 * The requests of one gesture, as one change for Undo (ruling 1860): the server joins those that carry
 * the same id. The break window sends up to three, "Schedule selected" one a Pool, and "Place the bouts"
 * saves before it generates.
 *
 * With no `crypto.randomUUID` (a page not served over HTTPS) each request is a change of its own: Undo
 * then takes one press for each.
 */
export function oneGesture(): InGesture {
  const id = globalThis.crypto?.randomUUID?.();
  return id ? (url) => `${url}?gesture=${id}` : asItIs;
}

/** For a request that is a gesture of its own. */
export const asItIs: InGesture = (url) => url;
