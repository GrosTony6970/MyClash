'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, type ApiFailure, type ApiResult } from '@myclash/api-client';
import type { ArmouryCallView, ArmouryView } from '@myclash/types/armoury';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

/** One Fighter of a call, as a press names her (`RollDto` of `apps/api/.../armoury.dto.ts`). */
export interface SeatRef {
  matchId: string;
  teamId: string;
  number: number;
}

/** A seat of a call as a press names it. */
export const seatRefOf = ({ matchId, teamId, number }: SeatRef): SeatRef => ({
  matchId,
  teamId,
  number,
});

/** What one press asks (`RollDto`'s kinds). */
export type RollAction =
  | { kind: 'initiative'; seats: 'all' | [SeatRef] }
  | { kind: 'weapon'; seats: 'all' | [SeatRef] }
  | { kind: 'typed-initiative'; seat: SeatRef; face: number }
  | { kind: 'fix-initiative'; seat: SeatRef; seq: number; face: number }
  | { kind: 'set'; seat: SeatRef; weapon: string }
  | { kind: 'exchange'; seats: [SeatRef, SeatRef] };

/** A press as sent: resent unchanged by "Try again", so the server's `client_uuid` replays it. */
export interface Press {
  callId: string;
  body: { clientUuid: string; seen: number; action: RollAction };
}

type CallAnswer = (
  callId: string,
  send: () => Promise<ApiResult<ArmouryCallView>>,
) => Promise<ApiResult<ArmouryCallView>>;

/** A failure the same press may get past: the network, or a 5xx. */
const mayResend = (r: ApiFailure) => r.kind === 'network' || (r.kind === 'http' && r.status >= 500);

/** The editor bar refused the write: the page then disables every control. */
const isForbidden = (r: ApiFailure) =>
  (r.kind === 'http' || r.kind === 'unauthenticated') && r.status === 403;

/**
 * Each call as its newest request answered it, kept by its id: an answer for one call never
 * replaces another (a press resent on Call 2 while Call 1 is shown). THE RACE: two answers for one
 * call can land out of order (a press's, and the read a moved call or a tab shown again sends).
 * Every read and write of a call takes a number of that call when it is sent, and only the newest
 * one's answer is kept. A press answered after a later read is then dropped: that read, or the
 * next one, brings it.
 */
function useNewestCalls() {
  const [calls, setCalls] = useState<Readonly<Record<string, ArmouryCallView>>>({});
  const latest = useRef(new Map<string, number>());
  // State is set in the answer's callback only, never in the turn of the effect that sent it.
  const callAnswer: CallAnswer = useCallback((callId, send) => {
    const n = (latest.current.get(callId) ?? 0) + 1;
    latest.current.set(callId, n);
    return send().then((r) => {
      if (latest.current.get(callId) === n && r.ok) {
        setCalls((now) => ({ ...now, [callId]: r.data }));
      }
      return r;
    });
  }, []);
  return { calls, callAnswer };
}

/**
 * The Tournament's view and the call shown: the newest call once the view lands, or the picker
 * (null). Both are read again when the tab is shown again.
 */
function useArmouryReads(base: string, callAnswer: CallAnswer) {
  const [view, setView] = useState<ArmouryView | null>(null);
  /** Undefined until the view lands; null: the picker. */
  const [shown, setShown] = useState<string | null | undefined>(undefined);
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  const readCall = useCallback(
    (callId: string) =>
      callAnswer(callId, () => apiRequest(apiUrl, `${base}/calls/${callId}`)).then((r) => {
        if (!r.ok) setFailure(r);
      }),
    [base, callAnswer],
  );
  const readView = useCallback(
    () =>
      apiRequest<ArmouryView>(apiUrl, base).then((r) => {
        if (!r.ok) return setFailure(r);
        setView(r.data);
        setShown((now) => (now === undefined ? (r.data.calls[0]?.id ?? null) : now));
      }),
    [base],
  );

  useEffect(() => {
    void readView();
  }, [readView]);
  useEffect(() => {
    if (shown) void readCall(shown);
  }, [shown, readCall]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void readView();
      if (shown) void readCall(shown);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [shown, readView, readCall]);

  return { view, shown, setShown, failure, setFailure, readView, readCall };
}

type Reads = ReturnType<typeof useArmouryReads>;

/**
 * The presses: one sent, answered by the call as it stands. A 409 `armoury_call_moved` reads the
 * call again and says so once; a network failure or a 5xx keeps the press for "Try again".
 * THE RACE: a double click. Both presses would carry one `seen`, and the server would refuse the
 * second as "the call has moved", for the organiser's own press. So one press is out at a time:
 * a press sent while one is out is dropped (a ref, as two clicks land before a render), and
 * `busy` lets the buttons say so.
 */
function usePresses(base: string, callAnswer: CallAnswer, reads: Reads) {
  const [moved, setMoved] = useState(false);
  const [pending, setPending] = useState<Press | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const out = useRef(false);
  const refusedBy = (r: ApiFailure) => {
    reads.setFailure(r);
    if (isForbidden(r)) setForbidden(true);
  };
  const answered = async (press: Press, r: ApiResult<ArmouryCallView>) => {
    setPending(!r.ok && mayResend(r) ? press : null);
    if (r.ok) return reads.setFailure(null);
    if (r.kind !== 'http' || r.code !== 'armoury_call_moved') return refusedBy(r);
    setMoved(true);
    reads.setFailure(null);
    await reads.readCall(press.callId);
  };
  const send = async (press: Press) => {
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setMoved(false);
    const path = `${base}/calls/${press.callId}/rolls`;
    try {
      const r = await callAnswer(press.callId, () =>
        apiRequest(apiUrl, path, { method: 'POST', body: press.body }),
      );
      await answered(press, r);
    } finally {
      out.current = false;
      setBusy(false);
    }
  };
  const forget = () => {
    setPending(null);
    setMoved(false);
  };
  return { moved, pending, forbidden, busy, refusedBy, send, forget };
}

/** Start a call over the ticked bouts; `replace` takes them from their live call. */
const startCall =
  (base: string, reads: Reads, refusedBy: (r: ApiFailure) => void) =>
  async (matchIds: string[], replace = false) => {
    const init = { method: 'POST' as const, body: { matchIds, ...(replace ? { replace } : {}) } };
    const r = await apiRequest<{ callId: string }>(apiUrl, `${base}/calls`, init);
    if (!r.ok) return refusedBy(r);
    reads.setFailure(null);
    await reads.readView();
    reads.setShown(r.data.callId);
  };

/**
 * The Armoury page's reads and writes (`tournaments/:id/armoury`): the Tournament's view, the call
 * shown (the newest by default; `show(null)` opens the picker), and the presses on it.
 */
export function useArmoury(tournamentId: string) {
  const base = `/api/v1/tournaments/${tournamentId}/armoury`;
  const { calls, callAnswer } = useNewestCalls();
  const reads = useArmouryReads(base, callAnswer);
  const presses = usePresses(base, callAnswer, reads);
  const shownCall = (reads.shown && calls[reads.shown]) || null;
  return {
    view: reads.view,
    call: shownCall,
    shown: reads.shown,
    failure: reads.failure,
    moved: presses.moved,
    pending: presses.pending,
    forbidden: presses.forbidden,
    /** A press is out: no other is sent until it is answered. */
    busy: presses.busy,
    /** Show a call, or the picker (null). A press waiting to resend was another call's: dropped. */
    show: (callId: string | null) => {
      presses.forget();
      reads.setFailure(null);
      reads.setShown(callId);
    },
    start: startCall(base, reads, presses.refusedBy),
    /** One press on the call shown, with the step the page saw. */
    roll: async (action: RollAction) => {
      if (!shownCall) return;
      const body = { clientUuid: crypto.randomUUID(), seen: shownCall.seen, action };
      await presses.send({ callId: shownCall.id, body });
    },
    /** "Try again": the press that failed on the way, unchanged. */
    retry: async () => {
      if (presses.pending) await presses.send(presses.pending);
    },
    /** "Done". */
    close: async () => {
      if (!shownCall) return;
      const path = `${base}/calls/${shownCall.id}/close`;
      const r = await callAnswer(shownCall.id, () => apiRequest(apiUrl, path, { method: 'POST' }));
      if (r.ok) await reads.readView();
      else presses.refusedBy(r);
    },
  };
}
