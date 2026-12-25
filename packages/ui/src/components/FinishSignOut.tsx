'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

const AGAIN_MS = 5_000;

/** When the note may have changed: a cookie tells nobody, so it is read again at each of these. */
const LOOK_AT = ['storage', 'focus', 'pageshow'] as const;
function onLook(look: () => void): () => void {
  for (const event of LOOK_AT) window.addEventListener(event, look);
  return () => {
    for (const event of LOOK_AT) window.removeEventListener(event, look);
  };
}

export interface FinishSignOutProps {
  /** Where the browser is: at each move the sign-out is tried again at once. */
  path: string;
  /** Never held, and nothing is asked there: a TV screen, and a page where a new login lands by itself. */
  isFree: boolean;
  /**
   * A sign-in form. Let go when the server fails, and not asked again: Ben must be able to sign in. His login
   * takes the place of the one that was left, and ending that one behind his form could end his.
   */
  isSignIn: boolean;
  /** Is a sign-out owed, of a login this app can see? `owedSignOut` of `@myclash/api-client`. */
  isOwed: () => boolean;
  /** Does it: `finishSignOut` of `@myclash/api-client`. Outside the component, so it stays the same one. */
  finish: () => Promise<'ended' | 'not-owed' | 'no-network' | 'failed'>;
  /** What a held page says. */
  label: string;
  children: ReactNode;
}

/**
 * Anna signed out with no network: the page changed, and her login stayed in the browser. While that
 * sign-out is owed, no page works before it is done: not at a load, not at a move inside the app. With no
 * network at all the page shows (nothing of hers can come), and the browser asks again every 5 seconds. With a
 * server that is slow, or fails, the page waits: its own reads would answer as Anna.
 *
 * At a load the page the server drew is on screen until React runs, and starts once before it is held: what
 * asks `/me` there stops with it.
 *
 * Mounted around the page by the root layouts of the three apps, so it has its own door
 * (`@myclash/ui/finish-sign-out`): the root barrel would come with it on every page of the pad.
 */
export function FinishSignOut(props: FinishSignOutProps) {
  const { path, isFree, isSignIn, isOwed, finish, label, children } = props;
  const owed = useSyncExternalStore(onLook, isOwed, () => false);
  /** The page shown although the sign-out is owed. */
  const [shown, setShown] = useState<string | null>(null);
  const asks = owed && !isFree;

  useEffect(() => {
    if (!asks) return;
    let isGone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      // An old browser that cannot ask must not hold the page for ever.
      const end = await finish().catch(() => 'no-network' as const);
      if (end === 'ended') return window.location.reload();
      if (isGone) return;
      const letsGo = end === 'failed' && isSignIn;
      setShown(end === 'failed' && !letsGo ? null : path);
      // Settled, and still owed: the other kind of login was left too.
      if ((end !== 'not-owed' || isOwed()) && !letsGo)
        timer = setTimeout(() => void ask(), AGAIN_MS);
    };
    void ask();
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, [asks, path, isSignIn, isOwed, finish]);

  if (!asks || shown === path) return children;
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <p role="status" className="text-sm font-semibold text-muted">
        {label}
      </p>
    </main>
  );
}
