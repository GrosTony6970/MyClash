/**
 * The API's refusals of a hit or a press that are about the PERSON who sends
 * it, not about one bout (rulings 244, 245): they meet every hit the tablet
 * holds, so the drain stops at the first one and the bar says which it is.
 *
 * Known by the `code` of the 403 (`staff/scoring-refusals.ts` in the API). A
 * 403 with any other code is about the bout (another piste, another Event): it
 * is held, and the queue goes on (rulings 242, 245a).
 */
export type CallerRefusal = 'account-refused' | 'pin-disabled' | 'pin-role-refused';

const BY_CODE = new Map<string, CallerRefusal>([
  ['account_cannot_score', 'account-refused'],
  ['staff_account_disabled', 'pin-disabled'],
  ['staff_role_not_allowed', 'pin-role-refused'],
]);

export function callerRefusalOf(code: string | null | undefined): CallerRefusal | undefined {
  return code == null ? undefined : BY_CODE.get(code);
}

/**
 * The server's last word on this tablet's caller was a refusal: a 401, or a `CallerRefusal`, to a
 * queued hit or to a press sent at once, a 401 to the heartbeat (`heardBeat`), or a 401 or 403 of
 * the staff session route (`staffSessionLive`) (ruling 1051). The pad's reads are then a
 * stranger's: the public bout read hides a draft Event's bout from a stranger as if it were
 * unknown, so its 404 says nothing about the bout (`readBout`). Cleared when the server takes a
 * send; a sign-in loads the pad again.
 */
let callerRefused = false;

/** Did the server refuse this tablet's caller, and take nothing from it since? */
export function isCallerRefused(): boolean {
  return callerRefused;
}

/**
 * An answer about this tablet's caller: the sync engine's drain stopped on one (`waitForCaller`),
 * the heartbeat met a 401, or the staff session route refused it.
 */
export function noteCallerRefused(): void {
  callerRefused = true;
}

/** The server took a send of this tablet. */
export function noteCallerTaken(): void {
  callerRefused = false;
}

let listener: ((caller: CallerRefusal) => void) | undefined;

/**
 * A press sent at once (a Reopen or a Reset of the clock, a correction, a
 * forfeit) is refused for who sends it too, and nothing of it is queued. The
 * sync engine listens here, so the bar says the cause with its ways out, as for a queued hit (ruling 311).
 * One listener: the pad builds one engine, on the bout screen.
 */
export function hearCallerRefusals(heard: (caller: CallerRefusal) => void): void {
  listener = heard;
}

/** Told by `refusalMessage`, where every refused press of the pad is worded. */
export function tellCallerRefusal(code: string | null): void {
  const caller = callerRefusalOf(code);
  if (!caller) return;
  callerRefused = true;
  listener?.(caller);
}

let sessionEnded: (() => void) | undefined;

/**
 * A press sent at once and answered "nobody is signed in" (ruling 342). The
 * bout screen listens and leaves for the sign-in screen. One listener, the
 * newest: the stop it hands back silences that screen alone, so an older
 * screen that leaves late does not silence the one that replaced it.
 */
export function hearSessionEnded(heard: () => void): () => void {
  sessionEnded = heard;
  return () => {
    if (sessionEnded === heard) sessionEnded = undefined;
  };
}

/** Told by `refusalMessage`, as `tellCallerRefusal` is. */
export function tellSessionEnded(): void {
  callerRefused = true;
  sessionEnded?.();
}
