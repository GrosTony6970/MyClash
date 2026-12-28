/**
 * Was a finished bout fought? The one owner, for the API and the picture of a finished bout (ruling 1958).
 *
 * On its own subpath and off the root barrel, which ships on every page of every app.
 */

/**
 * The end reasons of a bout that somebody gave up, or was put out of. An `override` is a forfeit
 * record too, but it holds the result of a bout that was fought, put by hand. The one list for "a
 * forfeit with no Start was not fought" (team size lock, attended bouts, head-to-head).
 */
export const GIVEN_UP_REASONS = ['forfeit', 'black_card'] as const;

/** Did somebody give this bout up, or was somebody put out of it, before its Start or after? */
export const givenUp = (endReason: string | null): boolean =>
  (GIVEN_UP_REASONS as readonly (string | null)[]).includes(endReason);

/** The two columns of a finished bout that say whether it was fought. */
export type EndedBout = { started_at: string | null; end_reason: string | null };

/** A finished bout was fought, unless it was given up before its Start (ruling 1740). */
export const wasFought = (bout: EndedBout): boolean =>
  bout.started_at !== null || !givenUp(bout.end_reason);
