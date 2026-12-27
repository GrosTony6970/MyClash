/**
 * The rhythm of a step, in milliseconds after the press. The lengths are written in `motion.css` too,
 * which plays them: `lengths.test.ts` holds the two equal, and holds each step to its time.
 *
 * Here and not in `motion/lengths.ts`, which every page of every app loads.
 */
export const PHOTO_MS = 420;
export const RISE_MS = 300;
export const BLADE_MS = 380;
export const STRIKE_MS = 420;
export const TRAVEL_MS = 420;
/** The VS is struck where the blades meet, as they meet. */
export const STRIKE_DELAY_MS = 300;

/** When each line of a scene starts to rise: one after the other, as the referee reads them. */
export const SOLO_DELAYS = {
  name: 140,
  school: 240,
  text: 320,
  number: (at: number) => 420 + at * 80,
};
export const PAIR_DELAYS = {
  name: 200,
  school: 280,
  number: (at: number) => 480 + at * 60,
  met: 760,
};
export const COMPARE_DELAYS = {
  name: 100,
  school: 180,
  line: (at: number) => 420 + at * 130,
  met: 900,
};
/** A team has up to ten Fighters: they come close behind each other. */
export const TEAM_SOLO_DELAYS = {
  name: 140,
  boutsWon: 240,
  member: (at: number) => 340 + at * 55,
};
export const TEAM_COMPARE_DELAYS = {
  name: 100,
  school: 180,
  boutsWon: 300,
  member: (at: number) => 400 + at * 50,
};
