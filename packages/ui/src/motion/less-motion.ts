/** Did this person ask their device for less motion? Read at each use: the setting can change. */

const query = () => matchMedia('(prefers-reduced-motion: reduce)');

export const wantsLessMotion = (): boolean => query().matches;

export function onLessMotionChange(listener: () => void): () => void {
  const watched = query();
  watched.addEventListener('change', listener);
  return () => watched.removeEventListener('change', listener);
}
