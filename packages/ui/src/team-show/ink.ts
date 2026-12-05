/**
 * The team lines' ink on the stage (`docs/design/display-kiosk.md`): one owner for the quiet step
 * and the side tints, which the lines under the clock and the declared pair share.
 */
import type { DisplayMatch } from '../types/match-events';
import { legibleOn, sideStyle } from '../utils/side-color';
import type { TvColor } from './bout';

/** The quiet stage ink (`docs/design/display-kiosk.md`): never the page's `text-muted`. */
export const QUIET = 'text-stage-foreground/60';

/** The side's tint on the stage, as its score's (`legibleOn(…, 'dark')`): large text only. */
export const tintOf = (match: DisplayMatch, color: TvColor) =>
  legibleOn(sideStyle(match.scoringConfig, color).border, 'dark');

/**
 * The side's tint for the small lines (`text-stage-club`, large only on a 1920 px screen):
 * lightened to 4.5:1, not the score's 3:1 (D36). The leg's names are `text-stage-subtitle` bold,
 * large from 1196 px, and keep `tintOf`.
 */
export const smallTintOf = (match: DisplayMatch, color: TvColor) =>
  legibleOn(sideStyle(match.scoringConfig, color).border, 'dark', 'small');
