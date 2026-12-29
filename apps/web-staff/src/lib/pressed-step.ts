import type { PresentationStep } from '@myclash/types/presentation';
import type { ShownBout } from './bout-read';

/** The bout on the screen once the server took a press of its presentation: that step, on that bout. */
export function withPressedStep(
  now: ShownBout | null,
  matchId: string,
  step: PresentationStep | null,
): ShownBout | null {
  if (now?.match.id !== matchId) return now;
  return { ...now, match: { ...now.match, presentationStep: step } };
}
