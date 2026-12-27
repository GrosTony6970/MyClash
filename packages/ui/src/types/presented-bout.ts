import type { PresentationStep } from '@myclash/types/presentation';

/**
 * What the bout's display payload says of its presentation (rulings 1822 to 1829). A part of
 * `DisplayMatch`. Read the step through `shownStepOf`, never alone. Absent from an older API: the
 * bout is not presented.
 */
export interface PresentedBout {
  /** The Tournament's setting holds this bout, it has its two sides, and it is not locked. */
  presentable?: boolean;
  /** The step the table referee set; null for none. */
  presentationStep?: PresentationStep | null;
  /** The bout for third place. Its round token is the final's. */
  bronzeBout?: boolean;
}
