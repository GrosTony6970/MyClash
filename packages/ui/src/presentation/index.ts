/**
 * The presentation of the two Fighters or the two teams of a final on the big screen
 * (`@myclash/ui/presentation`, rulings 1824 and 1827): red alone, blue alone, both around the VS, the
 * comparison.
 *
 * A subpath, never the root barrel: `packages/ui` is one CJS barrel with no tree-shaking, and every
 * public page loads it. The build guard (`scripts/check-scan-subpath.mjs`) refuses a root that reaches
 * this folder. The root holds `shownStepOf` and the slot's types.
 */
export { PresentationShow } from './PresentationShow';
