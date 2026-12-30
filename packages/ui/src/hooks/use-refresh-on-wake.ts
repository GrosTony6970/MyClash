import { useEffect } from 'react';

/**
 * Catch up the moment the screen comes back or regains the network. A
 * projector that was asleep, a laptop lid reopened, or a venue wifi blip all
 * land here — and none of them fire a postgres_changes event for what was
 * missed, so without this the board resumes showing stale state. Mirrors the
 * wake-up handling the scoring tablets already use (useLiceMatches).
 */
export function useRefreshOnWake(refresh: () => Promise<void>): void {
  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);
    return () => {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [refresh]);
}
