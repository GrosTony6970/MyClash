/**
 * A glide and a view transition last a third of a second of real time, which no fake clock holds.
 * So the page writes down each one as it starts, and a story reads the list later. The browser's own
 * functions still run: what is written down really plays.
 *
 * A story reads `window.__motion` in the same `page.evaluate` as the state of the page.
 */
import type { Page } from '@playwright/test';

interface Glide {
  /** The child's `data-glide-id`; null for an element that has none. */
  id: string | null;
  /** The `transform` of its first keyframe. */
  from: string;
  /** How far, in pixels, that first frame draws the element from its place on the screen. */
  shift: { x: number; y: number };
}

interface MotionRecord {
  glides: Glide[];
  /** Each view transition: the pseudo-elements that it animates. */
  transitions: string[][];
}

declare global {
  interface Window {
    __motion: MotionRecord;
  }
}

/** Before the page loads. */
export async function recordMotion(page: Page) {
  await page.addInitScript(() => {
    const motion: MotionRecord = { glides: [], transitions: [] };
    window.__motion = motion;

    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const place = this.getBoundingClientRect();
      const animation = animate.call(this, keyframes, options);
      const start = this.getBoundingClientRect();
      const [first] = Array.isArray(keyframes) ? keyframes : [];
      motion.glides.push({
        id: this.getAttribute('data-glide-id'),
        from: String(first?.transform),
        shift: { x: start.x - place.x, y: start.y - place.y },
      });
      return animation;
    };

    if (!document.startViewTransition) return;
    const startViewTransition = document.startViewTransition;
    document.startViewTransition = function (update) {
      const transition = startViewTransition.call(document, update);
      const write = () => {
        const parts = document
          .getAnimations()
          .map((one) => (one.effect as KeyframeEffect | null)?.pseudoElement ?? '');
        const names = parts.filter((part) => part.startsWith('::view-transition'));
        motion.transitions.push([...new Set(names)]);
      };
      // One that the browser skips never is ready: it plays nothing, so nothing is written down.
      transition.ready.then(write, () => {});
      return transition;
    };
  });
}
