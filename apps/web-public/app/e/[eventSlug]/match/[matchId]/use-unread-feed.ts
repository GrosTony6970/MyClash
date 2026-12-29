'use client';

import { useCallback, useEffect, useState } from 'react';

/** How often a page whose first read of the hits or cards failed asks again. */
const UNREAD_RETRY_MS = 15_000;

/** Which of the bout's hits and cards no read has given yet: an empty list would say "no exchanges". */
export function useUnreadFeed(first: { hits: unknown; cards: unknown }) {
  const [unread, setUnread] = useState({ hits: first.hits === null, cards: first.cards === null });
  /** What a later read brought. */
  const came = useCallback(
    (hits: boolean, cards: boolean) =>
      setUnread((now) => ({ hits: now.hits && !hits, cards: now.cards && !cards })),
    [],
  );
  return { unread, came };
}

/**
 * The live channel brings the next hit, never the ones before it: a first read that failed is asked
 * again until it lands. A finished bout (`off`) has the button only.
 */
export function useReadUntilCome(
  { unread, off }: { unread: { hits: boolean; cards: boolean }; off: boolean },
  read: () => Promise<boolean>,
) {
  const waiting = !off && (unread.hits || unread.cards);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void read(), UNREAD_RETRY_MS);
    return () => clearInterval(timer);
  }, [waiting, read]);
}
