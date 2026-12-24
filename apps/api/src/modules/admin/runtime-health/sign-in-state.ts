import { createHash } from 'node:crypto';
import type { WakeNotice, WakeNotices } from './wake-notice-state';

/**
 * Which unlisted sign-ins the operator was told of (ops dashboard slice 9, ruling 1632). The worker
 * writes it (`workers/sign-in-watch.ts`), the ops agent's door reads it.
 */
export const SIGN_IN_STATE_KEY = 'ops-agent:sign-ins';

/** By `accountHash`: a name of the server's accounts is never kept here. */
export type SignInState = WakeNotices;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the operator was told of a sign-in made at `at` (ms): a notice covers those before it and
 * those of the day after it (ruling 1632: one push per account per day; the later ones are in the
 * next email). By the sign-in's own time: asked by today's, yesterday's would ring again.
 */
export const isCovered = (notice: WakeNotice | undefined, at: number): boolean =>
  !!notice?.toldAt && at - Date.parse(notice.toldAt) < DAY_MS;

/** `null` is an account whose name has an odd shape: they all share one notice. */
export const accountHash = (account: string | null): string =>
  createHash('sha256')
    .update(account ?? '\u0000unreadable')
    .digest('hex');
