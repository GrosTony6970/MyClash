'use client';

import type { Presentation, PresentationStep } from '@myclash/types/presentation';
import { useEffect, useState } from 'react';
import type { DisplayMatch } from '../types/match-events';
import {
  advanceRead,
  heldAnswer,
  landRead,
  NO_READ,
  outdateRead,
  pairOf,
  retryRead,
  type ShownPresentation,
} from './read-memory';

/** After this long the first step asks once more: a text can change at the last moment. */
const FRESH_MS = 60_000;
/** A read that failed is asked again after this long, while the bout waits for its start. */
const RETRY_MS = 5_000;
/** A read that hangs is given up. The first answer of a busy server can take a dozen seconds. */
export const READ_LIMIT_MS = 30_000;

export interface PresentationRead {
  /** Null until it lands: the step is drawn from the scoreboard's own data meanwhile. */
  answer: ShownPresentation | null;
  /** The step that was on the screen when the first answer landed (`ReadMemory`). */
  late: PresentationStep | null;
}

/**
 * What to say of the two sides of this bout. The rules are in `read-memory.ts`; the memory is
 * adjusted during render, as the motion hooks do it, so the paint that brings another side is already
 * without the old side's numbers.
 */
export function usePresentation(
  apiBaseUrl: string,
  match: DisplayMatch,
  step: PresentationStep | null,
): PresentationRead {
  const [memory, setMemory] = useState(NO_READ);
  const next = advanceRead(memory, { pair: pairOf(match), step });
  if (next !== memory) setMemory(next);

  const { ask } = next;
  const waits = next.pair !== null;
  const matchId = match.id;
  useEffect(() => {
    if (!waits) return undefined;
    const request = new AbortController();
    let wanted = true;
    let timer = setTimeout(() => request.abort(), READ_LIMIT_MS);
    void readPresentation(apiBaseUrl, matchId, request.signal).then((answer) => {
      clearTimeout(timer);
      if (!wanted) return;
      if (answer === null) {
        timer = setTimeout(() => setMemory((held) => retryRead(held, ask)), RETRY_MS);
        return;
      }
      loadPictures(answer);
      setMemory((held) => landRead(held, ask, answer));
      timer = setTimeout(() => setMemory((held) => outdateRead(held, ask)), FRESH_MS);
    });
    return () => {
      wanted = false;
      clearTimeout(timer);
      request.abort();
    };
  }, [apiBaseUrl, matchId, waits, ask]);

  return { answer: heldAnswer(next), late: next.late };
}

/** Null for every failure: the TV says nothing of it, it asks again. */
async function readPresentation(
  apiBaseUrl: string,
  matchId: string,
  signal: AbortSignal,
): Promise<Presentation | null> {
  try {
    const url = `${apiBaseUrl}/api/v1/matches/${matchId}/presentation`;
    // With the login, as the scoreboard's reads: a club member's screen shows a hidden bout.
    const response = await fetch(url, { cache: 'no-store', credentials: 'include', signal });
    return response.ok ? ((await response.json()) as Presentation) : null;
  } catch {
    return null;
  }
}

/** The photos and the logos are in the browser before the first press. */
function loadPictures(answer: Presentation) {
  if (!answer.shown) return;
  for (const side of [answer.red, answer.blue]) {
    const urls =
      side.kind === 'team'
        ? [side.logoUrl, ...side.members.map(({ photoUrl }) => photoUrl)]
        : [side.photoUrl, side.club?.logoUrl];
    for (const url of urls) if (url) new Image().src = url;
  }
}
