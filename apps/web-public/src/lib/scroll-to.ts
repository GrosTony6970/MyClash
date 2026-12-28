import { wantsLessMotion } from '@myclash/ui';

/** Bring a line into view: a glide, or a cut for a reader who asked for less motion. */
export function scrollTo(el: Element, place: Omit<ScrollIntoViewOptions, 'behavior'>): void {
  el.scrollIntoView({ behavior: wantsLessMotion() ? 'auto' : 'smooth', ...place });
}
