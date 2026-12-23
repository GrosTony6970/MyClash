import { createHash } from 'node:crypto';

/**
 * Which unlisted sign-ins the operator was told of (ops dashboard slice 9, ruling 1632). The worker
 * writes it (`workers/sign-in-watch.ts`), the ops agent's door reads it. Apart from the wake-up's own
 * state, which forgets a key as soon as one read misses it.
 */
export const SIGN_IN_STATE_KEY = 'ops-agent:sign-ins';

export interface SignInNotice {
  /** When the ops agent was woken for this account (ISO); null while no call has answered. */
  toldAt: string | null;
  /** The calls made since the last one that answered, and when the last was made. */
  tries: number;
  triedAt: string;
}
/** By `accountHash`: a name of the server's accounts is never kept here. */
export type SignInState = Record<string, SignInNotice>;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the operator was told of a sign-in made at `at` (ms): a notice covers those before it and
 * those of the day after it (ruling 1632: one push per account per day; the later ones are in the
 * next email). By the sign-in's own time: asked by today's, yesterday's would ring again.
 */
export const isCovered = (notice: SignInNotice | undefined, at: number): boolean =>
  !!notice?.toldAt && at - Date.parse(notice.toldAt) < DAY_MS;

/** `null` is an account whose name has an odd shape: they all share one notice. */
export const accountHash = (account: string | null): string =>
  createHash('sha256')
    .update(account ?? '\u0000unreadable')
    .digest('hex');
