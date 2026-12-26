/**
 * How long each movement lasts, in milliseconds. A length that a class of `motion.css` plays is
 * written there too: the two must be equal, or the class goes before its movement ends.
 */
export const STAMP_MS = 140;
export const TICK_MS = 240;
export const ENTER_MS = 240;
export const LEAVE_MS = 240;
export const GLIDE_MS = 320;

/** More rows or cards than this in one paint are a catch-up, not a moment: none moves (call Q). */
export const CATCH_UP_LIMIT = 3;
