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

interface ViewTransitionRecord {
  /** The pseudo-elements that it animates, under less motion too: there they last 0s. */
  parts: string[];
  /** What takes part in it, by name, and how long its group lasts. */
  lengths: Record<string, string>;
}

interface MotionRecord {
  glides: Glide[];
  transitions: ViewTransitionRecord[];
}

declare global {
  interface Window {
    __motion: MotionRecord;
  }
}

/** Before the page loads. */
export async function recordMotion(page: Page) {
  await page.addInitScript(() => {
    window.__motion = { glides: [], transitions: [] };
  });
  await recordGlides(page);
  await recordViewTransitions(page);
}

async function recordGlides(page: Page) {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const place = this.getBoundingClientRect();
      const animation = animate.call(this, keyframes, options);
      const start = this.getBoundingClientRect();
      const [first] = Array.isArray(keyframes) ? keyframes : [];
      window.__motion.glides.push({
        id: this.getAttribute('data-glide-id'),
        from: String(first?.transform),
        shift: { x: start.x - place.x, y: start.y - place.y },
      });
      return animation;
    };
  });
}

async function recordViewTransitions(page: Page) {
  await page.addInitScript(() => {
    if (!document.startViewTransition) return;
    const startViewTransition = document.startViewTransition;
    document.startViewTransition = function (update) {
      const transition = startViewTransition.call(document, update);
      const write = () => {
        const parts = document
          .getAnimations()
          .map((one) => (one.effect as KeyframeEffect | null)?.pseudoElement ?? '');
        // React names an element for as long as the browser takes its picture: this runs before it
        // takes the name off again.
        const named = document.querySelectorAll<HTMLElement>('[style*="view-transition-name"]');
        const names = [...named].map((one) => one.style.viewTransitionName);
        const lengthOf = (name: string) =>
          getComputedStyle(document.documentElement, `::view-transition-group(${name})`)
            .animationDuration;
        window.__motion.transitions.push({
          // React itself hides the page's own picture and the overlay, with animations of no length.
          parts: [...new Set(parts)].filter(
            (part) =>
              part.startsWith('::view-transition-') && part !== '::view-transition-group(root)',
          ),
          lengths: Object.fromEntries(
            names.filter((name) => name !== 'none').map((name) => [name, lengthOf(name)]),
          ),
        });
      };
      // One that the browser skips never is ready: it plays nothing, so nothing is written down.
      transition.ready.then(write, () => {});
      return transition;
    };
  });
}
