/**
 * What the 5-minute check remembers of the things it woke the ops agent for (`workers/wake-notices.ts`
 * writes it, the ops agent's door reads it). Apart from the wake-up's own state, which forgets a key
 * as soon as one read misses it.
 */
export interface WakeNotice {
  /** When the ops agent was woken for this (ISO); null while no call has answered. */
  toldAt: string | null;
  /** The calls made since the last one that answered, and when the last was made. */
  tries: number;
  triedAt: string;
}
export type WakeNotices = Record<string, WakeNotice>;
