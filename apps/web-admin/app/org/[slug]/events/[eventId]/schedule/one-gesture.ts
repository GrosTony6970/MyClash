/**
 * The requests of one gesture, as one change for Undo (ruling 1860): the server joins those that carry
 * the same id. The break window sends up to three, and "Generate Grid" saves before it generates.
 *
 * With no `crypto.randomUUID` (a page not served over HTTPS) each request is a change of its own: Undo
 * then takes one press for each.
 */
export function oneGesture(): (url: string) => string {
  const id = globalThis.crypto?.randomUUID?.();
  return id ? (url) => `${url}?gesture=${id}` : asItIs;
}

export const asItIs = (url: string): string => url;
